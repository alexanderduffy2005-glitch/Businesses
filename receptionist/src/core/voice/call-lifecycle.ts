/** A call's record from the moment it rings to the end-of-call report. */
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { businesses, calls, clients, inboxItems, type CallAction, type CallRow } from '@/db/schema';
import type { CallOutcome } from '../calls';
import { normaliseUkPhone } from '../phone';
import { each } from '../run';
import { mayReach } from '../stage';
import type { CallEnd, CallStart } from './types';

/** callerNumber is null when it is hidden, or is the business's own because the call was forwarded. */
export type ActiveCall = { call: CallRow; businessId: string; callerNumber: string | null };

export const FOLLOW_UP_MESSAGE = 'Follow up needed: the system had a problem during this call. Listen to the recording or read the transcript.';

/** Whether a number is answered: "stopped" while the founder has paused it, or once its business has closed. "practice" answers approved people only. */
export async function phoneLineState(db: Db, toNumber: string): Promise<'open' | 'stopped' | 'practice' | 'unknown'> {
  const to = normaliseUkPhone(toNumber);
  const [b] = to ? await db.select({ stage: businesses.stage, paused: businesses.phonePausedAt, closed: businesses.closedAt }).from(businesses).where(eq(businesses.phoneNumber, to)) : [];
  return !b ? 'unknown' : b.paused || b.closed ? 'stopped' : b.stage === 'practice' ? 'practice' : 'open';
}

/**
 * Finds the business by the number dialled and opens (or re-opens) its call record. Null when no business uses the
 * number, its line is stopped, or it is practising and the caller is not approved; a call already open carries on.
 */
export async function startCall(db: Db, e: CallStart): Promise<ActiveCall | null> {
  const to = normaliseUkPhone(e.toNumber);
  if (!to) return null;
  const [biz] = await db.select({ id: businesses.id, stage: businesses.stage, usual: businesses.usualNumber, paused: businesses.phonePausedAt, closed: businesses.closedAt }).from(businesses).where(eq(businesses.phoneNumber, to));
  if (!biz) return null;
  // Some networks show the number that forwarded the call. Taken as the caller's, it would make strangers one client.
  const shown = e.fromNumber ? normaliseUkPhone(e.fromNumber) ?? e.fromNumber : null;
  const from = shown === to || shown === biz.usual ? null : shown;
  const known = () => db.select().from(calls).where(and(eq(calls.providerCallId, e.providerCallId), eq(calls.businessId, biz.id)));
  if (biz.paused || biz.closed || !(await mayReach(db, biz, from ?? ''))) {
    const [call] = await known();
    return call ? { call, businessId: biz.id, callerNumber: from } : null;
  }
  const [client] = from
    ? await db.select({ id: clients.id }).from(clients).where(and(eq(clients.businessId, biz.id), eq(clients.phone, from)))
    : [];
  await db.insert(calls).values({
    businessId: biz.id, providerCallId: e.providerCallId, toNumber: to, fromNumber: from ?? 'withheld',
    clientId: client?.id ?? null, startedAt: e.startedAt, status: 'in_progress', outcome: null,
  }).onConflictDoNothing({ target: calls.providerCallId });
  const [call] = await known();
  return call ? { call, businessId: biz.id, callerNumber: from } : null;
}

/** The call a mid-call message belongs to; opens it if the start message never arrived. */
export const getActiveCall = (db: Db, e: CallStart) => startCall(db, e);

export async function recordAction(db: Db, callId: string, a: CallAction): Promise<void> {
  await db.update(calls).set({ actions: sql`${calls.actions} || ${JSON.stringify([a])}::jsonb` }).where(and(eq(calls.id, callId), isNull(calls.erasedAt)));
}

const PRIORITY: [CallAction['kind'], CallOutcome][] = [
  ['booked', 'booked'], ['rescheduled', 'rescheduled'], ['cancelled', 'cancelled'],
  ['lead', 'lead'], ['callback', 'callback_requested'], ['message', 'message'],
];

/** How the call is described when the phone service never said how it ended. */
export const NO_REPORT = 'no-report';
const STUCK_AFTER_MS = 60 * 60_000;

export function outcomeFor(
  actions: CallAction[], endedReason: string, call?: { direction: CallRow['direction']; callerSpoke: boolean },
): CallOutcome {
  for (const [kind, outcome] of PRIORITY) if (actions.some((a) => a.kind === kind)) return outcome;
  if (call?.direction === 'outbound' && !call.callerSpoke) return 'no_answer';
  return endedReason === 'customer-ended-call' || endedReason === NO_REPORT ? 'abandoned' : 'faq';
}

type Ending = Pick<CallEnd, 'endedReason' | 'transcript' | 'recordingUrl' | 'phoneCompanyCallId' | 'costMicros'> & { durationSeconds: number };

/** Marks a locked call as ended, ready for its job sheet. A call that only hit errors leaves the owner a follow-up. */
async function finish(tx: Db, row: CallRow, end: Ending): Promise<CallRow> {
  let actions = row.actions;
  if (actions.length && actions.every((a) => a.kind === 'error')) {
    const [item] = await tx.insert(inboxItems).values({
      businessId: row.businessId, callId: row.id, clientId: row.clientId, kind: 'message', body: FOLLOW_UP_MESSAGE,
    }).returning();
    actions = [...actions, { kind: 'message', inboxItemId: item.id }];
  }
  const callerSpoke = end.transcript.some((t) => t.speaker === 'caller');
  const [call] = await tx.update(calls).set({
    ...end, status: 'ended', actions, summaryStatus: 'pending',
    outcome: outcomeFor(actions, end.endedReason, { direction: row.direction, callerSpoke }),
  }).where(eq(calls.id, row.id)).returning();
  return call;
}

/** Stores the end-of-call report once. `firstEnd` is false for a repeated report, which changes nothing. */
export async function endCall(db: Db, e: CallEnd): Promise<{ call: CallRow; firstEnd: boolean } | null> {
  const active = await startCall(db, e);
  if (!active) return null;
  const ending: Ending = {
    endedReason: e.endedReason, transcript: e.transcript, recordingUrl: e.recordingUrl, phoneCompanyCallId: e.phoneCompanyCallId, costMicros: e.costMicros,
    durationSeconds: Math.max(0, Math.round((e.endedAt.getTime() - e.startedAt.getTime()) / 1000)),
  };
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(calls).where(eq(calls.id, active.call.id)).for('update');
    if (row.erasedAt) return { call: row, firstEnd: false };
    if (row.status !== 'ended') return { call: await finish(tx as unknown as Db, row, ending), firstEnd: true };
    if (row.endedReason !== NO_REPORT) return { call: row, firstEnd: false };
    // The call was closed for want of a report, and here it is: keep what was said. The owner has already been told of the call.
    const [call] = await tx.update(calls).set(ending).where(eq(calls.id, row.id)).returning();
    return { call, firstEnd: false };
  });
}

/** Ends calls still "in progress" an hour after they started: their end-of-call report was lost. */
export async function closeStuckCalls(db: Db, now: Date): Promise<number> {
  const stuck = and(eq(calls.status, 'in_progress'), lt(calls.startedAt, new Date(now.getTime() - STUCK_AFTER_MS)));
  let closed = 0;
  await each('closing call', await db.select({ id: calls.id }).from(calls).where(stuck), async ({ id }) => {
    await db.transaction(async (tx) => {
      const [row] = await tx.select().from(calls).where(and(eq(calls.id, id), stuck)).for('update');
      if (!row) return;
      await finish(tx as unknown as Db, row, { endedReason: NO_REPORT, transcript: [], recordingUrl: null, phoneCompanyCallId: null, costMicros: null, durationSeconds: 0 });
      closed++;
    });
  });
  return closed;
}
