/** Whether the app is working, and what is wrong if not. */
import { and, count, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { calls, messages, systemState } from '@/db/schema';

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
  const [{ late }] = await db.select({ late: count() }).from(calls).where(and(
    eq(calls.status, 'ended'), inArray(calls.summaryStatus, ['pending', 'failed']), isNull(calls.erasedAt),
    sql`${calls.startedAt} + make_interval(secs => coalesce(${calls.durationSeconds}, 0)) < ${new Date(now.getTime() - HOUR_MS).toISOString()}::timestamptz`,
  ));
  if (Number(late)) found.push({ key: 'job-sheets', text: 'A call ended more than an hour ago and still has no job sheet.' });
  return found;
}
