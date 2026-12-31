/** Turns what happened (outbox events) into the texts and emails it calls for. */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { bookings, businesses, calls, clients, messages, outbox, staff, type Booking, type CallRow, type Staff } from '@/db/schema';
import { isUkMobile } from '../phone';
import { queueCallback } from './callbacks';
import { textDueAt, type Hold } from './timing';
import type { MessageKind } from './types';

type Event = typeof outbox.$inferSelect;
type NewMessage = Omit<typeof messages.$inferInsert, 'kind'> & { kind: MessageKind };

/** Queues a message unless one with the same key already exists. */
export async function insertMessage(tx: Db, row: NewMessage): Promise<boolean> {
  return (await tx.insert(messages).values(row).onConflictDoNothing({ target: messages.key }).returning({ id: messages.id })).length > 0;
}

/** A client's text and email; one that cannot be sent is recorded with the reason, so the owner can see why. */
export async function insertClientMessages(tx: Db, client: { phone: string; email: string | null },
  row: Omit<NewMessage, 'key' | 'channel' | 'audience'>, keyFor: (channel: 'sms' | 'email') => string): Promise<number> {
  const skip = { sms: isUkMobile(client.phone) ? null : 'No mobile number', email: client.email?.trim() ? null : 'No email address' };
  let n = 0;
  for (const channel of ['sms', 'email'] as const) {
    const error = skip[channel];
    if (await insertMessage(tx, { ...row, audience: 'client', channel, key: keyFor(channel), ...(error ? { status: 'skipped', error } : {}) })) n++;
  }
  return n;
}

/** A booking in a staff member's job sheet, as it was when the sheet was queued. */
export type QueuedBooking = { id: string; startsAt: string; status: string; newToThem?: boolean };

/** The soonest of these that is still to come: someone may be about to set off for it, whether or not it has just moved. */
const soonest = (now: Date, ...times: (Date | string | undefined)[]): Date | undefined => {
  const ahead = times.flatMap((t) => (t ? [new Date(t).getTime()] : [])).filter((t) => t > now.getTime());
  return ahead.length ? new Date(Math.min(...ahead)) : undefined;
};
type Timing = { urgent?: boolean; startsAt?: Date };
const holdFor = (t: Timing): { hold: Hold } => ({ hold: { ...(t.urgent ? { urgent: true } : {}), ...(t.startsAt ? { startsAt: t.startsAt.toISOString() } : {}) } });

const contacts = (m: { mobile: string | null; email: string | null }) =>
  [...(m.mobile ? ['sms' as const] : []), ...(m.email ? ['email' as const] : [])];

async function insertStaffMessages(tx: Db, e: Event, members: Staff[], now: Date,
  row: Pick<NewMessage, 'kind' | 'bookingId' | 'callId' | 'data'>, timing: Timing) {
  for (const m of members) {
    if (!m.active || !m.sendJobSheets) continue;
    for (const channel of contacts(m)) {
      await insertMessage(tx, {
        ...row, data: { ...row.data, ...holdFor(timing) }, businessId: e.businessId, groupKey: e.id, key: `${e.id}:staff:${row.kind}:${m.id}:${channel}`,
        audience: 'staff', channel, staffId: m.id, dueAt: channel === 'sms' ? textDueAt(now, timing) : now,
      });
    }
  }
}

const CHANGES: Record<string, { client: MessageKind; staff: MessageKind }> = {
  'booking.created': { client: 'client.booked', staff: 'staff.booked' },
  'booking.rescheduled': { client: 'client.moved', staff: 'staff.moved' },
  'booking.cancelled': { client: 'client.cancelled', staff: 'staff.cancelled' },
};

async function bookingChanged(tx: Db, e: Event, now: Date) {
  const p = e.payload as {
    bookingId: string; callId?: string | null; startsAt?: string; staffId?: string; previousStartsAt?: string; previousStaffId?: string;
  };
  const [row] = await tx.select({ b: bookings, client: clients }).from(bookings).innerJoin(clients, eq(clients.id, bookings.clientId))
    .where(and(eq(bookings.id, p.bookingId), eq(bookings.businessId, e.businessId)));
  if (!row) return;
  const kinds = CHANGES[e.kind];
  // The change as it was made: a message about it is dropped if the booking has changed again by the time it is sent.
  const data = {
    startsAt: p.startsAt ?? row.b.startsAt.toISOString(), staffId: p.staffId ?? row.b.staffId,
    ...(p.previousStartsAt ? { previousStartsAt: p.previousStartsAt, previousStaffId: p.previousStaffId } : {}),
  };
  const about = { bookingId: row.b.id, callId: p.callId ?? null, data };
  await insertClientMessages(tx, row.client, { ...about, businessId: e.businessId, groupKey: e.id, kind: kinds.client, dueAt: now },
    (channel) => `${e.id}:client::${channel}`);
  const members = async (id: string) => tx.select().from(staff).where(and(eq(staff.id, id), eq(staff.businessId, e.businessId)));
  const timing = { startsAt: soonest(now, data.startsAt, p.previousStartsAt) };
  // Changes made on a call reach the staff member in that call's job sheet.
  if (!p.callId) await insertStaffMessages(tx, e, await members(data.staffId), now, { ...about, kind: kinds.staff }, timing);
  if (p.previousStaffId && p.previousStaffId !== data.staffId) {
    await insertStaffMessages(tx, e, await members(p.previousStaffId), now, { ...about, kind: 'staff.gone' }, timing);
  }
}

async function callSummarised(tx: Db, e: Event, now: Date) {
  const [row] = await tx.select({ call: calls, business: businesses }).from(calls).innerJoin(businesses, eq(businesses.id, calls.businessId))
    .where(and(eq(calls.id, e.payload.callId as string), eq(calls.businessId, e.businessId)));
  if (!row) return;
  const { call, business } = row;
  await queueCallback(tx, call, now); // before the owner's messages, which say whether we will ring back
  const ids = bookingIdsOf(call);
  const changed = ids.length ? await tx.select().from(bookings).where(and(eq(bookings.businessId, e.businessId), inArray(bookings.id, ids))) : [];
  const first = changed.find((b) => b.id === ids[0]);
  const urgent = call.jobSheet?.urgency === 'urgent';
  const prefs = business.notificationPrefs;
  const moves = (await tx.select({ p: outbox.payload }).from(outbox).where(and(
    eq(outbox.businessId, e.businessId), eq(outbox.kind, 'booking.rescheduled'), sql`${outbox.payload}->>'callId' = ${call.id}`,
  )).orderBy(asc(outbox.createdAt))).map((r) => r.p as { bookingId: string; previousStartsAt: string; previousStaffId: string });
  const movesOf = (b: { id: string }) => moves.filter((x) => x.bookingId === b.id);
  const timing = (bs: Booking[]): Timing => ({ urgent, startsAt: soonest(now, ...bs.flatMap((b) => [b.startsAt, ...movesOf(b).map((x) => x.previousStartsAt)])) });
  for (const [channel, on] of [['sms', prefs.sms && business.notifyMobile], ['email', prefs.email && business.notifyEmail]] as const) {
    if (!on) continue;
    await insertMessage(tx, {
      businessId: e.businessId, groupKey: e.id, key: `${e.id}:owner::${channel}`, audience: 'owner', channel, kind: 'owner.call',
      callId: call.id, bookingId: first?.id ?? null, dueAt: channel === 'sms' ? textDueAt(now, timing(first ? [first] : [])) : now, data: holdFor(timing(first ? [first] : [])),
    });
  }
  for (const staffId of new Set(changed.map((b) => b.staffId))) {
    const theirs = changed.filter((b) => b.staffId === staffId).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    const members = await tx.select().from(staff).where(and(eq(staff.id, staffId), eq(staff.businessId, e.businessId)));
    await insertStaffMessages(tx, e, members, now, {
      kind: 'staff.sheet', callId: call.id, bookingId: theirs[0].id,
      data: { bookings: theirs.map((b): QueuedBooking => ({
        id: b.id, startsAt: b.startsAt.toISOString(), status: b.status,
        newToThem: call.actions.some((a) => a.kind === 'booked' && a.bookingId === b.id) || (!!movesOf(b)[0] && movesOf(b)[0].previousStaffId !== b.staffId),
      })) },
    }, timing(theirs));
  }
}

/** The bookings a call made, moved or cancelled, in order, each once. */
export const bookingIdsOf = (call: Pick<CallRow, 'actions'>): string[] =>
  [...new Set(call.actions.flatMap((a) => ('bookingId' in a ? [a.bookingId] : [])))];

/** Handles every waiting event, each on its own: one that fails is logged and left for the next run. Returns how many were handled. */
export async function processOutbox(db: Db, now: Date): Promise<number> {
  const waiting = await db.select({ id: outbox.id }).from(outbox).where(isNull(outbox.processedAt)).orderBy(asc(outbox.createdAt));
  let done = 0;
  for (const { id } of waiting) {
    try {
      await db.transaction(async (t) => {
        const tx = t as unknown as Db;
        const [e] = await tx.select().from(outbox).where(and(eq(outbox.id, id), isNull(outbox.processedAt))).for('update', { skipLocked: true });
        if (!e) return;
        if (CHANGES[e.kind]) await bookingChanged(tx, e, now);
        else if (e.kind === 'call.summarised') await callSummarised(tx, e, now);
        await tx.update(outbox).set({ processedAt: now }).where(eq(outbox.id, id));
        done++;
      });
    } catch (err) {
      console.error(`outbox event ${id} failed`, err);
    }
  }
  return done;
}
