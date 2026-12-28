/** Whether the app is working, and what is wrong if not. */
import { and, count, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { businesses, calls, messages, systemState } from '@/db/schema';
import { DELETED } from './clients';
import { KEEP_DAYS } from './privacy/dates';
import { KEEP_TRYING_MS } from './voice/recordings';

const RUN = 'every-minute job';
const LATE_MS = 5 * 60_000, HOUR_MS = 3600_000, DAY_MS = 24 * HOUR_MS;
const IN_A_ROW = 3;

type Run = { failing: Record<string, number> };

/** What each part of the every-minute job does, for the founder to read. */
const PARTS: Record<string, string> = {
  stuckCalls: 'Tidying up calls that never ended', reminders: 'Writing reminders', reports: 'Writing weekly reports', billing: 'Working out bills',
  events: 'Writing messages', messages: 'Sending messages', callBacks: 'Ringing people back', jobSheets: 'Writing job sheets',
  extras: 'Charging for extra minutes', recordings: 'Saving recordings', cleanedUp: 'The nightly clean-up', alerts: 'Emailing you about problems',
};

/** Notes that the job ran, and how many times in a row each part has now failed. */
export async function noteRun(db: Db, errors: string[], now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(systemState).where(eq(systemState.key, RUN)).for('update');
    const last = (before?.value as Run | undefined)?.failing ?? {};
    const value: Run = { failing: Object.fromEntries([...new Set(errors)].map((e) => [e, (last[e] ?? 0) + 1])) };
    await tx.insert(systemState).values({ key: RUN, value, updatedAt: now }).onConflictDoUpdate({ target: systemState.key, set: { value, updatedAt: now } });
  });
}

export async function lastRun(db: Db): Promise<Date | null> {
  const [r] = await db.select({ at: systemState.updatedAt }).from(systemState).where(eq(systemState.key, RUN));
  return r?.at ?? null;
}

export async function health(db: Db, now: Date): Promise<{ ok: boolean; why: ('database' | 'every-minute job')[] }> {
  try {
    const at = await lastRun(db);
    return at && now.getTime() - at.getTime() <= LATE_MS ? { ok: true, why: [] } : { ok: false, why: ['every-minute job'] };
  } catch (e) {
    console.error('health: the database did not answer', e);
    return { ok: false, why: ['database'] };
  }
}

export type Problem = { key: string; text: string };

/** Whether something is still here two days after the clean-up should have removed it: one bad night puts itself right. */
async function overdue(db: Db, now: Date): Promise<boolean> {
  const at = now.toISOString(), before = new Date(now.getTime() - 2 * DAY_MS);
  const [call] = await db.select({ id: calls.id }).from(calls).innerJoin(businesses, eq(businesses.id, calls.businessId)).where(or(
    and(or(isNotNull(calls.recordingPath), isNotNull(calls.recordingUrl)), sql`${calls.startedAt} < ${at}::timestamptz - make_interval(days => ${businesses.recordingDays} + 2)`),
    and(lt(calls.erasedAt, before), ne(calls.fromNumber, DELETED)),
  )).limit(1);
  const [business] = await db.select({ id: businesses.id }).from(businesses).where(lt(businesses.closedAt, new Date(before.getTime() - KEEP_DAYS * DAY_MS))).limit(1);
  return !!call || !!business;
}

/** What the founder should look at. The words never name anyone: they are emailed. */
export async function findProblems(db: Db, now: Date): Promise<Problem[]> {
  const found: Problem[] = [];
  const [run] = await db.select().from(systemState).where(eq(systemState.key, RUN));
  for (const [part, n] of Object.entries((run?.value as Run | undefined)?.failing ?? {})) {
    if (n >= IN_A_ROW) found.push({ key: `part:${part}`, text: `${PARTS[part] ?? part} has failed at least three times in a row.` });
  }
  const [{ lost }] = await db.select({ lost: count() }).from(messages)
    .where(and(inArray(messages.status, ['failed', 'unsure']), gt(messages.dueAt, new Date(now.getTime() - DAY_MS))));
  if (Number(lost)) found.push({ key: 'messages', text: 'Some texts or emails did not go through in the last day.' });
  // Only a problem at our end is tried again, and a second refusal is not a blip. The last try is an hour away: too long to wait.
  const [{ refused }] = await db.select({ refused: count() }).from(messages).where(and(eq(messages.status, 'queued'), isNotNull(messages.error), gte(messages.attempts, 2)));
  if (Number(refused)) found.push({ key: 'refused', text: 'Texts or emails are failing. We are still trying to send them.' });
  const endedAnHourAgo = sql`${calls.startedAt} + make_interval(secs => coalesce(${calls.durationSeconds}, 0)) < ${new Date(now.getTime() - HOUR_MS).toISOString()}::timestamptz`;
  const [{ late }] = await db.select({ late: count() }).from(calls).where(and(
    eq(calls.status, 'ended'), inArray(calls.summaryStatus, ['pending', 'failed']), isNull(calls.erasedAt),
    endedAnHourAgo,
  ));
  if (Number(late)) found.push({ key: 'job-sheets', text: 'A call ended more than an hour ago and still has no job sheet.' });
  const [{ unsaved }] = await db.select({ unsaved: count() }).from(calls).where(and(
    isNotNull(calls.recordingUrl), isNull(calls.recordingPath), isNull(calls.erasedAt), gt(calls.startedAt, new Date(now.getTime() - KEEP_TRYING_MS)), endedAnHourAgo,
  ));
  if (Number(unsaved)) found.push({ key: 'recordings', text: 'The recording of a call has not been saved, more than an hour after it ended. We keep trying for three days.' });
  if (await overdue(db, now)) found.push({ key: 'not-deleted', text: 'Something that should have been deleted is still here. The nightly clean-up tries again each night.' });
  return found;
}
