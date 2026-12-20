/** A call's record from the moment it rings to the end-of-call report. */
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { businesses, calls, clients, inboxItems, type CallAction, type CallRow } from '@/db/schema';
import type { CallOutcome } from '../calls';
import { normaliseUkPhone } from '../phone';
import type { CallEnd, CallStart } from './types';

export type ActiveCall = { call: CallRow; businessId: string };

export const FOLLOW_UP_MESSAGE = 'Follow up needed: the system had a problem during this call. Listen to the recording or read the transcript.';

/** Finds the business by the number dialled and opens (or re-opens) its call record. Null when no business uses the number. */
export async function startCall(db: Db, e: CallStart): Promise<ActiveCall | null> {
  const to = normaliseUkPhone(e.toNumber);
  if (!to) return null;
  const [biz] = await db.select({ id: businesses.id }).from(businesses).where(eq(businesses.phoneNumber, to));
  if (!biz) return null;
  const from = e.fromNumber ? normaliseUkPhone(e.fromNumber) ?? e.fromNumber : null;
  const [client] = from
    ? await db.select({ id: clients.id }).from(clients).where(and(eq(clients.businessId, biz.id), eq(clients.phone, from)))
    : [];
  await db.insert(calls).values({
    businessId: biz.id, providerCallId: e.providerCallId, toNumber: to, fromNumber: from ?? 'withheld',
    clientId: client?.id ?? null, startedAt: e.startedAt, status: 'in_progress', outcome: null,
  }).onConflictDoNothing({ target: calls.providerCallId });
  const [call] = await db.select().from(calls).where(and(eq(calls.providerCallId, e.providerCallId), eq(calls.businessId, biz.id)));
  return call ? { call, businessId: biz.id } : null;
}

/** The call a mid-call message belongs to; opens it if the start message never arrived. */
export const getActiveCall = (db: Db, e: CallStart) => startCall(db, e);

export async function recordAction(db: Db, callId: string, a: CallAction): Promise<void> {
  await db.update(calls).set({ actions: sql`${calls.actions} || ${JSON.stringify([a])}::jsonb` }).where(eq(calls.id, callId));
}

const PRIORITY: [CallAction['kind'], CallOutcome][] = [
  ['booked', 'booked'], ['rescheduled', 'rescheduled'], ['cancelled', 'cancelled'],
  ['lead', 'lead'], ['callback', 'callback_requested'], ['message', 'message'],
];

export function outcomeFor(actions: CallAction[], endedReason: string): CallOutcome {
  for (const [kind, outcome] of PRIORITY) if (actions.some((a) => a.kind === kind)) return outcome;
  return endedReason === 'customer-ended-call' ? 'abandoned' : 'faq';
}

/** Stores the end-of-call report once. `firstEnd` is false for a repeated report, which changes nothing. */
export async function endCall(db: Db, e: CallEnd): Promise<{ call: CallRow; firstEnd: boolean } | null> {
  const active = await startCall(db, e);
  if (!active) return null;
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(calls).where(eq(calls.id, active.call.id)).for('update');
    if (row.status === 'ended') return { call: row, firstEnd: false };
    let actions = row.actions;
    if (actions.length && actions.every((a) => a.kind === 'error')) {
      const [item] = await tx.insert(inboxItems).values({
        businessId: row.businessId, callId: row.id, clientId: row.clientId, kind: 'message', body: FOLLOW_UP_MESSAGE,
      }).returning();
      actions = [...actions, { kind: 'message', inboxItemId: item.id }];
    }
    const [call] = await tx.update(calls).set({
      status: 'ended', endedReason: e.endedReason, actions, outcome: outcomeFor(actions, e.endedReason),
      durationSeconds: Math.max(0, Math.round((e.endedAt.getTime() - e.startedAt.getTime()) / 1000)),
      transcript: e.transcript, recordingUrl: e.recordingUrl, summaryStatus: 'pending',
    }).where(eq(calls.id, row.id)).returning();
    return { call, firstEnd: true };
  });
}
