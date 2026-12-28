/** Sends what is due: each message once, trying again only when it certainly did not go. */
import { and, asc, eq, lt, lte } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { bookings, clients, inboxItems, messages, type Message } from '@/db/schema';
import { displayPhone } from '../phone';
import { formatDateTime } from '../time';
import { render } from './render';
import { RETRY_MINUTES } from './timing';
import type { SendResult, Senders } from './types';

const MIN = 60_000;
/** A message still "sending" after this long belonged to a run that died; it may or may not have gone. */
const STUCK_MS = 10 * MIN;
/** If none of these reached the client, someone should ring them. */
const MUST_ARRIVE = ['client.booked', 'client.moved', 'client.cancelled'];

type Patch = Partial<typeof messages.$inferInsert>;

/** Takes the next due message, so that no other run can. */
async function claim(db: Db, now: Date): Promise<Message | null> {
  return db.transaction(async (tx) => {
    const [m] = await tx.select().from(messages).where(and(eq(messages.status, 'queued'), lte(messages.dueAt, now)))
      .orderBy(asc(messages.dueAt), asc(messages.createdAt)).limit(1).for('update', { skipLocked: true });
    if (!m) return null;
    const [mine] = await tx.update(messages).set({ status: 'sending', claimedAt: now, attempts: m.attempts + 1 }).where(eq(messages.id, m.id)).returning();
    return mine;
  });
}

/** Records how a message ended. When a client could not be told either way, the owner gets one inbox item asking them to ring. */
async function settle(db: Db, m: Message, patch: Patch): Promise<void> {
  await db.transaction(async (tx) => {
    // Locking the text and email together means that whichever ends last sees how the other ended.
    const group = await tx.select().from(messages).where(and(eq(messages.businessId, m.businessId), eq(messages.groupKey, m.groupKey), eq(messages.audience, m.audience)))
      .orderBy(asc(messages.id)).for('update');
    // Another run may have given up on this one already; only news that it did arrive changes that.
    if (group.find((x) => x.id === m.id)?.status !== 'sending' && patch.status !== 'sent') return;
    await tx.update(messages).set(patch).where(eq(messages.id, m.id));
    const lost = patch.status === 'failed' || patch.status === 'unsure';
    if (!lost || !MUST_ARRIVE.includes(m.kind) || !m.bookingId) return;
    const others = group.filter((x) => x.id !== m.id && x.kind === m.kind);
    if (others.some((x) => ['sent', 'queued', 'sending'].includes(x.status))) return;
    const [row] = await tx.select({ startsAt: bookings.startsAt, client: clients }).from(bookings).innerJoin(clients, eq(clients.id, bookings.clientId))
      .where(and(eq(bookings.id, m.bookingId), eq(bookings.businessId, m.businessId)));
    if (!row) return;
    await tx.insert(inboxItems).values({
      businessId: m.businessId, clientId: row.client.id, kind: 'message',
      body: `We couldn't reach ${row.client.name} about their booking on ${formatDateTime(row.startsAt)}. Please ring them on ${displayPhone(row.client.phone)}.`,
    });
  });
}

/** After a failure that certainly sent nothing: when to try again, or that it is over. */
function afterFailure(m: Message, now: Date, error: string, retry: boolean): Patch {
  const wait = RETRY_MINUTES[m.attempts - 1];
  return retry && wait !== undefined
    ? { status: 'queued', dueAt: new Date(now.getTime() + wait * MIN), error, claimedAt: null }
    : { status: 'failed', error };
}

async function sendOne(db: Db, m: Message, senders: Senders, now: Date, baseUrl: string): Promise<Patch> {
  let content;
  try {
    const r = await render(db, m, now, baseUrl);
    if ('skip' in r) return { status: 'skipped', error: r.skip };
    content = r.send;
    const { to, subject, text, html } = content;
    await db.update(messages).set({ to, subject, text, html }).where(eq(messages.id, m.id));
  } catch (e) {
    console.error(`message ${m.id} could not be written`, e);
    return afterFailure(m, now, 'The message could not be written', true);
  }
  const sender = senders[m.channel];
  let r: SendResult;
  try {
    r = await sender.send(content, m.key);
  } catch (e) {
    console.error(`message ${m.id} may not have been sent`, e);
    return { status: 'unsure', error: 'It is not known whether this arrived', provider: sender.name };
  }
  return r.ok ? { status: 'sent', sentAt: now, error: null, provider: sender.name, providerId: r.id }
    : { ...afterFailure(m, now, r.error, r.retry), provider: sender.name };
}

export async function sendDue(db: Db, senders: Senders, now: Date, baseUrl: string): Promise<{ sent: number; failed: number; skipped: number }> {
  const stuck = await db.select().from(messages).where(and(eq(messages.status, 'sending'), lt(messages.claimedAt, new Date(now.getTime() - STUCK_MS))));
  for (const m of stuck) await settle(db, m, { status: 'unsure', error: 'It is not known whether this arrived' });

  const n = { sent: 0, failed: 0, skipped: 0 };
  for (let m = await claim(db, now); m; m = await claim(db, now)) {
    const patch = await sendOne(db, m, senders, now, baseUrl);
    await settle(db, m, patch);
    if (patch.status === 'sent') n.sent++;
    else if (patch.status === 'skipped') n.skipped++;
    else if (patch.status !== 'queued') n.failed++;
  }
  return n;
}
