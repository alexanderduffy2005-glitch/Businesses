/**
 * Who has been deleted lately, kept with the recordings and not in the database, so that restoring a backup of the
 * database does not bring them back. It holds ids only: no names or numbers.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@/db/client';
import { bookings, businesses, callbacks, calls, clients, messages, outbox } from '@/db/schema';
import { DELETED } from '../clients';
import type { RecordingStore } from '../voice/recordings';
import { removeBusiness } from './closing';
import { callsOf, eraseCalls, removeClient } from './erase';

const PREFIX = 'deleted-';
/** Longer than any backup is kept. */
const KEEP_MS = 14 * 24 * 60 * 60_000;
export const RESTORED = 'Restored from a backup';

const deletion = z.object({
  at: z.string(), businessId: z.string().uuid(), callIds: z.array(z.string().uuid()), clientId: z.string().uuid().optional(), wholeBusiness: z.literal(true).optional(),
});
export type Deletion = z.infer<typeof deletion>;

/** Write this before deleting anything. If it cannot be written, nothing may be deleted. */
export async function noteDeletion(store: RecordingStore, d: Deletion): Promise<void> {
  await store.put(`${PREFIX}${Date.parse(d.at)}-${randomUUID()}.json`, new TextEncoder().encode(JSON.stringify(d)));
}

export async function listDeletions(store: RecordingStore): Promise<Deletion[]> {
  const found: Deletion[] = [];
  for (const key of await store.list(PREFIX)) {
    const file = await store.get(key);
    if (!file) continue; // cleared since
    try { found.push(deletion.parse(JSON.parse(new TextDecoder().decode(file)))); } catch { throw new Error(`${key} could not be read`); }
  }
  return found;
}

/** Forgets deletions older than every backup. */
export async function clearOldDeletions(store: RecordingStore, now: Date): Promise<void> {
  for (const key of await store.list(PREFIX)) {
    if (Number(key.slice(PREFIX.length).split('-')[0]) < now.getTime() - KEEP_MS) await store.delete(key);
  }
}

async function removePerson(db: Db, store: RecordingStore, d: Deletion, now: Date): Promise<boolean> {
  const who = d.clientId ? and(eq(clients.id, d.clientId), eq(clients.businessId, d.businessId), ne(clients.phone, DELETED)) : null;
  const [client] = who ? await db.select().from(clients).where(who) : [];
  const ids = [...new Set([...d.callIds, ...(client ? (await callsOf(db, d.businessId, client)).map((c) => c.id) : [])])];
  const [there] = ids.length ? await db.select({ id: calls.id }).from(calls).where(and(inArray(calls.id, ids), ne(calls.fromNumber, DELETED))).limit(1) : [];
  if (!client && !there) return false;
  await eraseCalls(db, store, d.businessId, ids, now);
  if (who) await db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const [c] = await tx.select().from(clients).where(who).for('update');
    if (!c) return;
    // Nobody can be deleted while they have a booking to come, so any in the backup had been cancelled since.
    await tx.update(bookings).set({ status: 'cancelled', cancelledAt: now }).where(and(eq(bookings.clientId, c.id), eq(bookings.status, 'booked'), gt(bookings.endsAt, new Date(d.at))));
    await removeClient(tx, c, now);
  });
  return true;
}

/**
 * Run once after restoring a backup: deletes again whoever was deleted since, and stops whatever was waiting to go out,
 * because it has probably gone already. Safe to run again.
 */
export async function applyAfterRestore(db: Db, store: RecordingStore, now: Date): Promise<{ people: number; businesses: number; messagesStopped: number; callBacksStopped: number }> {
  // First, before anything else can send them.
  const stopped = await db.update(messages).set({ status: 'skipped', error: RESTORED, claimedAt: null }).where(inArray(messages.status, ['queued', 'sending'])).returning({ id: messages.id });
  const rings = await db.update(callbacks).set({ status: 'cancelled', reason: RESTORED }).where(inArray(callbacks.status, ['queued', 'dialling'])).returning({ id: callbacks.id });
  await db.update(outbox).set({ processedAt: now }).where(isNull(outbox.processedAt));

  let people = 0, gone = 0;
  for (const d of await listDeletions(store)) {
    if (d.wholeBusiness) {
      const [b] = await db.update(businesses).set({ closedAt: sql`coalesce(${businesses.closedAt}, ${now.toISOString()}::timestamptz)` }).where(eq(businesses.id, d.businessId)).returning({ id: businesses.id });
      if (b) { await removeBusiness(db, store, b.id); gone++; }
    } else if (await removePerson(db, store, d, now)) people++;
  }
  return { people, businesses: gone, messagesStopped: stopped.length, callBacksStopped: rings.length };
}
