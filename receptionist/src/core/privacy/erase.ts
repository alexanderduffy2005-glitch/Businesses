/**
 * Deletes a person: a client, or a caller who never became one. What stays is the date, length and outcome of their
 * calls, so bills still add up, and their past bookings under one shared "Deleted client".
 */
import { and, eq, exists, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { bookings, callbacks, calls, clients, inboxItems, messages, outbox } from '@/db/schema';
import { can, resolveBusinessId, type SessionUser } from '../access';
import { DELETED, DELETED_NAME } from '../clients';
import { ForbiddenError, NotFoundError } from '../errors';
import { ValidationError } from '../setup';
import { formatDateTime } from '../time';
import { logAccess } from './access-log';
import { recordingKey, type RecordingStore } from '../voice/recordings';

const ON_THE_PHONE = 'They are on the phone now. Try again when the call has ended.';
const UUID = /^[0-9a-f-]{36}$/i;

const plain = (s: string) => s.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
/** Whether two names match, whatever their capitals, spacing and style of apostrophe. */
export const sameName = (a: string, b: string): boolean => plain(a) !== '' && plain(a) === plain(b);

function allowed(actor: SessionUser, businessId: string) {
  if (!can(actor, 'managePersonalData')) throw new ForbiddenError();
  resolveBusinessId(actor, businessId);
}

/**
 * Removes everything said on these calls. If it stops part way, running it again finishes it: the calls are marked
 * first, so nothing that finishes late can write to them, then the recordings go, and only then what links to them.
 */
export async function eraseCalls(db: Db, store: RecordingStore, businessId: string, callIds: string[], now: Date): Promise<void> {
  if (!callIds.length) return;
  const these = and(eq(calls.businessId, businessId), inArray(calls.id, callIds));
  const marked = await db.update(calls).set({
    erasedAt: sql`coalesce(${calls.erasedAt}, ${now.toISOString()}::timestamptz)`, status: 'ended', summaryStatus: 'none', recordingUrl: null,
  }).where(these).returning({ id: calls.id });
  const ids = marked.map((c) => c.id);
  if (!ids.length) return;
  for (const id of ids) await store.delete(recordingKey(id));
  await db.transaction(async (tx) => {
    // Events first: whoever is dealing with one holds it, so any messages it makes exist before they are deleted here.
    await tx.update(outbox).set({ processedAt: now }).where(and(
      eq(outbox.businessId, businessId), isNull(outbox.processedAt), eq(outbox.kind, 'call.summarised'), inArray(sql`${outbox.payload}->>'callId'`, ids),
    ));
    await tx.delete(inboxItems).where(and(eq(inboxItems.businessId, businessId), inArray(inboxItems.callId, ids)));
    await tx.delete(callbacks).where(and(eq(callbacks.businessId, businessId), inArray(callbacks.callId, ids)));
    // A client's own message about their booking says nothing about anyone else on the call. It goes when that client does.
    await tx.delete(messages).where(and(eq(messages.businessId, businessId), inArray(messages.callId, ids), or(ne(messages.audience, 'client'), isNull(messages.bookingId))));
    await tx.update(calls).set({
      clientId: null, fromNumber: DELETED, transcript: null, jobSheet: null, summary: null, toolResults: {}, actions: [], recordingPath: null, summaryClaimedAt: null,
    }).where(inArray(calls.id, ids));
  });
}

type Person = { id: string; phone: string };

/** Calls linked to the client, from their number, or that made or changed one of their bookings from any phone; not those already blank. */
const callsOf = (db: Db, businessId: string, c: Person) => {
  const theirs = and(eq(bookings.businessId, businessId), eq(bookings.clientId, c.id));
  return db.select({ id: calls.id, status: calls.status }).from(calls).where(and(eq(calls.businessId, businessId), ne(calls.fromNumber, DELETED), or(
    eq(calls.clientId, c.id), eq(calls.fromNumber, c.phone),
    exists(db.select({ id: bookings.id }).from(bookings).where(and(theirs, or(
      eq(bookings.callId, calls.id),
      sql`exists (select 1 from jsonb_array_elements(${calls.actions}) a where a->>'bookingId' = ${bookings.id}::text)`,
    )))),
  )));
};

async function refuseIfRinging(db: Db, businessId: string, phone: string) {
  const [ringing] = await db.select({ id: callbacks.id }).from(callbacks)
    .where(and(eq(callbacks.businessId, businessId), eq(callbacks.phone, phone), eq(callbacks.status, 'dialling'))).limit(1);
  if (ringing) throw new ValidationError(ON_THE_PHONE);
}

/** Their calls, unless they still need something from us: then it says what to do first. */
async function readyToErase(db: Db, businessId: string, c: Person, now: Date): Promise<string[]> {
  const [next] = await db.select({ startsAt: bookings.startsAt }).from(bookings)
    .where(and(eq(bookings.businessId, businessId), eq(bookings.clientId, c.id), eq(bookings.status, 'booked'), gt(bookings.endsAt, now)))
    .orderBy(bookings.startsAt).limit(1);
  if (next) throw new ValidationError(`Cancel their booking on ${formatDateTime(next.startsAt)} first`);
  await refuseIfRinging(db, businessId, c.phone);
  const rows = await callsOf(db, businessId, c);
  if (rows.some((r) => r.status === 'in_progress')) throw new ValidationError(ON_THE_PHONE);
  return rows.map((r) => r.id);
}

/** The one client who stands in for everyone deleted from this business. */
async function deletedClient(tx: Db, businessId: string): Promise<string> {
  await tx.insert(clients).values({ businessId, name: DELETED_NAME, phone: DELETED }).onConflictDoNothing();
  const [c] = await tx.select({ id: clients.id }).from(clients).where(and(eq(clients.businessId, businessId), eq(clients.phone, DELETED)));
  return c.id;
}

/** Deletes a client. Their name must be typed first: it cannot be undone. Safe to run again if it stops part way. */
export async function eraseClient(db: Db, store: RecordingStore, actor: SessionUser, businessId: string, clientId: string, typedName: string, now: Date): Promise<void> {
  allowed(actor, businessId);
  if (!UUID.test(clientId)) throw new NotFoundError();
  const who = and(eq(clients.id, clientId), eq(clients.businessId, businessId), ne(clients.phone, DELETED));
  const [client] = await db.select().from(clients).where(who);
  if (!client) throw new NotFoundError();
  if (!sameName(typedName, client.name)) throw new ValidationError("Type the client's name to confirm");

  await eraseCalls(db, store, businessId, await readyToErase(db, businessId, client, now), now);

  await db.transaction(async (t) => {
    const tx = t as unknown as Db;
    // Held until the end, so nobody can book them in or link a new call to them meanwhile.
    const [c] = await tx.select().from(clients).where(who).for('update');
    if (!c) return;
    if ((await readyToErase(tx, businessId, c, now)).length) throw new ValidationError('They have just rung. Try again.');
    const theirs = (await tx.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.businessId, businessId), eq(bookings.clientId, c.id)))).map((b) => b.id);
    if (theirs.length) {
      await tx.update(outbox).set({ processedAt: now }).where(and(
        eq(outbox.businessId, businessId), isNull(outbox.processedAt), inArray(sql`${outbox.payload}->>'bookingId'`, theirs),
      ));
    }
    const sentTo = [c.phone, ...(c.email?.trim() ? [c.email.trim().toLowerCase()] : [])];
    await tx.delete(messages).where(and(eq(messages.businessId, businessId), or(
      theirs.length ? inArray(messages.bookingId, theirs) : undefined,
      and(eq(messages.audience, 'client'), inArray(sql`lower(${messages.to})`, sentTo)),
    )));
    await tx.delete(inboxItems).where(and(eq(inboxItems.businessId, businessId), eq(inboxItems.clientId, c.id)));
    await tx.delete(callbacks).where(and(eq(callbacks.businessId, businessId), or(eq(callbacks.clientId, c.id), eq(callbacks.phone, c.phone))));
    if (theirs.length) {
      await tx.update(bookings).set({ clientId: await deletedClient(tx, businessId), clientNotes: null, callerAnswers: {}, ownerNotes: null })
        .where(inArray(bookings.id, theirs));
    }
    await tx.delete(clients).where(eq(clients.id, c.id));
  });
  await logAccess(db, actor, businessId, 'client.deleted', clientId, now);
}

/** Deletes a caller who never became a client: all their calls, or only this one if they withheld their number. */
export async function eraseCaller(db: Db, store: RecordingStore, actor: SessionUser, businessId: string, callId: string, typed: string, now: Date): Promise<void> {
  allowed(actor, businessId);
  if (!UUID.test(callId)) throw new NotFoundError();
  const [call] = await db.select().from(calls).where(and(eq(calls.id, callId), eq(calls.businessId, businessId)));
  if (!call || call.fromNumber === DELETED) throw new NotFoundError();
  const withheld = call.fromNumber === 'withheld';
  const [client] = withheld ? [] : await db.select({ id: clients.id }).from(clients).where(and(eq(clients.businessId, businessId), eq(clients.phone, call.fromNumber)));
  if (call.clientId || client) throw new ValidationError('This caller is a client now. Delete them from their client page.');
  if (!sameName(typed, 'delete')) throw new ValidationError('Type delete to confirm');
  if (!withheld) await refuseIfRinging(db, businessId, call.fromNumber);
  const theirs = await db.select({ id: calls.id, status: calls.status }).from(calls).where(and(
    eq(calls.businessId, businessId), isNull(calls.clientId), withheld ? eq(calls.id, callId) : eq(calls.fromNumber, call.fromNumber),
  ));
  if (theirs.some((c) => c.status === 'in_progress')) throw new ValidationError(ON_THE_PHONE);
  await eraseCalls(db, store, businessId, theirs.map((c) => c.id), now);
  await logAccess(db, actor, businessId, 'caller.deleted', callId, now);
}
