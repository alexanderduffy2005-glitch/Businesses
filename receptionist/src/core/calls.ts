import { and, count, desc, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { calls, clients, bookings, type CallRow } from '@/db/schema';
import { NotFoundError } from './errors';

export type CallOutcome = NonNullable<CallRow['outcome']>;
export const OUTCOME_LABELS: Record<CallOutcome, string> = {
  booked: 'Booked', rescheduled: 'Rescheduled', cancelled: 'Cancelled', faq: 'Question answered', message: 'Message',
  lead: 'Lead', callback_requested: 'Callback requested', abandoned: 'Hung up', no_answer: 'No answer',
};
/** The label for a call's outcome; a call still in progress has none yet. */
export const outcomeLabel = (o: CallOutcome | null) => (o ? OUTCOME_LABELS[o] : 'In progress');
const PAGE = 25;

export async function listCalls(db: Db, businessId: string, q: { outcome?: CallOutcome; page?: number }) {
  const page = Math.max(1, q.page ?? 1);
  const where = and(eq(calls.businessId, businessId), q.outcome ? eq(calls.outcome, q.outcome) : undefined);
  const rows = await db.select({
    id: calls.id, direction: calls.direction, startedAt: calls.startedAt, fromNumber: calls.fromNumber, outcome: calls.outcome,
    durationSeconds: calls.durationSeconds, clientId: calls.clientId, clientName: clients.name,
  }).from(calls).leftJoin(clients, eq(clients.id, calls.clientId))
    .where(where).orderBy(desc(calls.startedAt)).limit(PAGE).offset((page - 1) * PAGE);
  const [{ n }] = await db.select({ n: count() }).from(calls).where(where);
  return { rows, total: Number(n), page, pages: Math.max(1, Math.ceil(Number(n) / PAGE)) };
}

export async function getCall(db: Db, businessId: string, callId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(callId)) throw new NotFoundError();
  const [row] = await db.select({ call: calls, clientName: clients.name })
    .from(calls).leftJoin(clients, eq(clients.id, calls.clientId))
    .where(and(eq(calls.id, callId), eq(calls.businessId, businessId)));
  if (!row) throw new NotFoundError();
  const [b] = await db.select({ id: bookings.id }).from(bookings)
    .where(and(eq(bookings.callId, callId), eq(bookings.businessId, businessId))).limit(1);
  return { ...row.call, clientName: row.clientName, bookingId: b?.id ?? null };
}
