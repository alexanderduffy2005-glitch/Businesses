/** Rings back people who hung up before getting help: once, in opening hours, and only if they still need it. */
import { and, asc, eq, gt, inArray, isNull, lt, lte } from 'drizzle-orm';
import { each, read, type Now } from '../run';
import type { Db } from '@/db/client';
import { businesses, callbacks, calls, inboxItems, type Callback, type CallRow } from '@/db/schema';
import { isOpenAt, loadOpening, nextOpenTime } from '../opening';
import { displayPhone, isUkMobile } from '../phone';
import { getSettings } from '../settings';
import { callBacksAllowed, mayReach } from '../stage';
import { buildAssistant } from '../voice/agent-config';
import type { Dialler } from './types';

const MIN = 60_000, HOUR = 60 * MIN;
const WAIT_MS = 5 * MIN;
const LATEST_MS = 48 * HOUR;
const ONCE_PER_MS = 24 * HOUR;
const JUST_NOW_MS = 15 * MIN;
/** An attempt still "dialling" after this long belonged to a run that died. */
const STUCK_MS = 10 * MIN;

const plus = (d: Date, ms: number) => new Date(d.getTime() + ms);
const endOf = (c: Pick<CallRow, 'startedAt' | 'durationSeconds'>) => plus(c.startedAt, c.durationSeconds * 1000);
/** Ordinary landlines and mobiles. Never 070, 08 or 09: a forged caller ID could make us ring a number that charges for it. */
const canRing = (phone: string) => isUkMobile(phone) || /^\+44[123]\d{8,9}$/.test(phone);

const rungToday = async (tx: Db, who: { businessId: string; phone: string }, now: Date): Promise<boolean> => (await tx.select({ id: callbacks.id }).from(callbacks)
  .where(and(eq(callbacks.businessId, who.businessId), eq(callbacks.phone, who.phone), eq(callbacks.status, 'done'), gt(callbacks.startedAt, plus(now, -ONCE_PER_MS))))
  .limit(1)).length > 0;

/** Plans a call-back for a call that has just had its job sheet written, if the caller hung up without being helped. */
export async function queueCallback(tx: Db, call: CallRow, now: Date): Promise<Callback | null> {
  const phone = call.fromNumber;
  if (call.direction !== 'inbound' || call.outcome !== 'abandoned' || call.endedReason !== 'customer-ended-call') return null;
  if (call.jobSheet?.resolved !== false || !canRing(phone)) return null;
  const [biz] = await tx.select({ stage: businesses.stage, on: businesses.callBackHangUps, line: businesses.phoneNumber, paused: businesses.phonePausedAt, closed: businesses.closedAt }).from(businesses).where(eq(businesses.id, call.businessId));
  if (!biz?.on || biz.paused || biz.closed || phone === biz.line) return null;
  const [waiting] = await tx.select({ id: callbacks.id }).from(callbacks).where(and(
    eq(callbacks.businessId, call.businessId), eq(callbacks.phone, phone), inArray(callbacks.status, ['queued', 'dialling']),
  )).limit(1);
  if (waiting || await rungToday(tx, { businessId: call.businessId, phone }, now)) return null;
  if (!(await callBacksAllowed(tx, biz))) {
    const body = `They hung up before getting help. Please ring them back on ${displayPhone(phone)}.`;
    const [asked] = await tx.select({ id: inboxItems.id }).from(inboxItems).where(and(eq(inboxItems.businessId, call.businessId), eq(inboxItems.body, body), isNull(inboxItems.doneAt))).limit(1);
    if (!asked) await tx.insert(inboxItems).values({ businessId: call.businessId, callId: call.id, clientId: call.clientId, kind: 'callback', body });
    return null;
  }
  const ended = endOf(call);
  const dueAt = nextOpenTime(await loadOpening(tx, call.businessId), plus(ended, WAIT_MS), plus(ended, LATEST_MS));
  if (!dueAt) return null;
  const [row] = await tx.insert(callbacks).values({ businessId: call.businessId, callId: call.id, clientId: call.clientId, phone, dueAt })
    .onConflictDoNothing().returning(); // this call already has one, or another run has just added one for this person
  return row ?? null;
}

/** Records a call-back that will not happen. The owner was told we would ring, so unless there is no need they are asked to. */
async function giveUp(tx: Db, cb: Callback, patch: { status: 'cancelled' | 'failed'; reason: string; provider?: string }, tellOwner: boolean) {
  await tx.update(callbacks).set(patch).where(eq(callbacks.id, cb.id));
  if (tellOwner) await tx.insert(inboxItems).values({
    businessId: cb.businessId, callId: cb.callId, clientId: cb.clientId, kind: 'callback',
    body: `We couldn't ring ${displayPhone(cb.phone)} back after they hung up. Please ring them.`,
  });
}

/** Has the person been in touch since? "wait" while they are on the phone, or until we know if a later call helped them. */
async function sinceThen(tx: Db, cb: Callback, call: CallRow): Promise<'helped' | 'wait' | 'no'> {
  const later = await tx.select().from(calls).where(and(
    eq(calls.businessId, cb.businessId), eq(calls.direction, 'inbound'), eq(calls.fromNumber, cb.phone), gt(calls.startedAt, call.startedAt),
  ));
  if (later.some((c) => c.status === 'ended' && c.outcome !== 'abandoned')) return 'helped';
  return later.some((c) => c.status !== 'ended' || c.summaryStatus !== 'done') ? 'wait' : 'no';
}

/** Decides what to do with one due call-back, and takes it if it should ring now. */
async function claim(db: Db, id: string, now: Date): Promise<{ cb: Callback; call: CallRow; from: string } | null> {
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const [cb] = await tx.select().from(callbacks).where(and(eq(callbacks.id, id), eq(callbacks.status, 'queued'))).for('update', { skipLocked: true });
    if (!cb) return null;
    const [{ call, biz }] = await tx.select({ call: calls, biz: businesses }).from(calls).innerJoin(businesses, eq(businesses.id, calls.businessId)).where(eq(calls.id, cb.callId));
    const cancel = async (reason: string, tellOwner: boolean) => { await giveUp(tx, cb, { status: 'cancelled', reason }, tellOwner); return null; };
    if (biz.closedAt) return cancel('The business has closed', false);
    if (!biz.callBackHangUps) return cancel('Switched off', false);
    const since = await sinceThen(tx, cb, call);
    if (since === 'helped') return cancel('They rang again', false);
    if (await rungToday(tx, cb, now)) return cancel('Already rung back', false);
    if (!(await callBacksAllowed(tx, biz))) return cancel('Ringing people back is switched off', true);
    if (!(await mayReach(tx, biz, cb.phone))) return cancel('Practice: not rung', false);
    if (biz.phonePausedAt) return cancel('Phone line paused', true);
    if (!biz.phoneNumber) return cancel('No phone number set', true);
    const latest = plus(endOf(call), LATEST_MS);
    if (now > latest) return cancel('Too late to ring back', true);
    if (since === 'wait') return null;
    const opening = await loadOpening(tx, cb.businessId);
    if (!isOpenAt(opening, now)) {
      const dueAt = nextOpenTime(opening, now, latest);
      if (!dueAt) return cancel('Too late to ring back', true);
      await tx.update(callbacks).set({ dueAt }).where(eq(callbacks.id, id));
      return null;
    }
    const [mine] = await tx.update(callbacks).set({ status: 'dialling', startedAt: now }).where(eq(callbacks.id, id)).returning();
    return { cb: mine, call, from: biz.phoneNumber };
  });
}

/** Rings everyone who is due. Each is tried once; an attempt that fails is not repeated. Returns how many were rung. */
export async function startCallbacks(db: Db, dialler: Dialler, clock: Now, opts: { baseUrl: string; secret: string; model: string }): Promise<number> {
  const UNKNOWN = 'It is not known whether this rang';
  const stuck = and(eq(callbacks.status, 'dialling'), lt(callbacks.startedAt, plus(read(clock), -STUCK_MS)));
  await each('call-back', await db.select({ id: callbacks.id }).from(callbacks).where(stuck), async ({ id }) => {
    await db.transaction(async (tx) => {
      const [cb] = await tx.select().from(callbacks).where(and(eq(callbacks.id, id), stuck)).for('update');
      if (cb) await giveUp(tx as unknown as Db, cb, { status: 'failed', reason: UNKNOWN }, true);
    });
  });
  const due = await db.select({ id: callbacks.id }).from(callbacks)
    .where(and(eq(callbacks.status, 'queued'), lte(callbacks.dueAt, read(clock)))).orderBy(asc(callbacks.dueAt));
  let rung = 0;
  await each('call-back', due, async ({ id }) => {
    const now = read(clock);
    const mine = await claim(db, id, now);
    if (!mine) return;
    const { cb, call, from } = mine;
    const fail = (reason: string) => db.transaction((tx) => giveUp(tx as unknown as Db, cb, { status: 'failed', reason, provider: dialler.name }, true));
    let r;
    try {
      const assistant = buildAssistant(await getSettings(db, cb.businessId), now, {
        serverUrl: `${opts.baseUrl.replace(/\/+$/, '')}/api/voice/vapi`, secret: opts.secret, model: opts.model,
        callBack: now.getTime() - endOf(call).getTime() <= JUST_NOW_MS ? 'just-now' : 'earlier',
      });
      r = await dialler.dial({ callbackId: cb.id, to: cb.phone, from, assistant });
    } catch (e) {
      console.error(`call-back ${cb.id} may not have rung`, e);
      await fail(UNKNOWN);
      return;
    }
    if (!r.ok) { await fail(r.error); return; }
    await db.update(callbacks).set({
      status: 'done', provider: dialler.name, resultCallId: r.providerCallId ? await recordOutgoing(db, cb, r.providerCallId, from, now) : null,
    }).where(eq(callbacks.id, cb.id));
    rung++;
  });
  return rung;
}

/** Opens the call's record as one of ours, or marks it as ours if the phone service has already reported it. */
async function recordOutgoing(db: Db, cb: Callback, providerCallId: string, line: string, now: Date): Promise<string> {
  const [row] = await db.insert(calls).values({
    businessId: cb.businessId, providerCallId, direction: 'outbound', fromNumber: cb.phone, toNumber: line, clientId: cb.clientId,
    startedAt: now, status: 'in_progress',
  }).onConflictDoUpdate({ target: calls.providerCallId, set: { direction: 'outbound' } }).returning({ id: calls.id });
  return row.id;
}
