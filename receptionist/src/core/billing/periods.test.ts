import { describe, it, expect } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { billingPeriods, calls, subscriptions } from '@/db/schema';
import { breakRow, createTestDb } from '@/test/db';
import { addCall, addPlan, seedSalon } from '@/test/fixtures';
import { closePeriods, currentPeriod, rollPeriods, startSubscription } from './periods';

const at = (date: string, time = '10:00') => new Date(`${date}T${time}:00Z`);
const periods = (db: Db, subscriptionId: string) => db.select().from(billingPeriods).where(eq(billingPeriods.subscriptionId, subscriptionId)).orderBy(asc(billingPeriods.startsOn));
const span = (p: { seq: number; startsOn: string; endsOn: string }) => [p.seq, p.startsOn, p.endsOn];
const subNow = async (db: Db, id: string) => (await db.select().from(subscriptions).where(eq(subscriptions.id, id)))[0];

async function started(on: string, opts: Parameters<typeof addPlan>[2] = {}) {
  const db = await createTestDb();
  const { biz } = await seedSalon(db);
  const sub = await addPlan(db, biz.id, opts);
  await startSubscription(db, sub.id, on);
  return { db, biz, sub };
}

describe('billing months', () => {
  it('a plan with no trial starts its first paid month that day', async () => {
    const { db, sub } = await started('2027-01-31');
    expect(await subNow(db, sub.id)).toMatchObject({ status: 'active', anchorOn: '2027-01-31' });
    expect((await periods(db, sub.id)).map(span)).toEqual([[1, '2027-01-31', '2027-02-28']]);
    await rollPeriods(db, at('2027-04-01'));
    expect((await periods(db, sub.id)).map(span)).toEqual([[1, '2027-01-31', '2027-02-28'], [2, '2027-02-28', '2027-03-31'], [3, '2027-03-31', '2027-04-30']]);
  });

  it('a trial comes first, and the paid months count from the day it ends', async () => {
    const { db, sub } = await started('2027-01-01', { trialDays: 14 });
    expect((await subNow(db, sub.id)).status).toBe('trial');
    expect(await rollPeriods(db, at('2027-01-14'))).toBe(0);
    expect(await rollPeriods(db, at('2027-01-15', '00:00'))).toBe(1);
    expect((await periods(db, sub.id)).map(span)).toEqual([[0, '2027-01-01', '2027-01-15'], [1, '2027-01-15', '2027-02-15']]);
    expect(await subNow(db, sub.id)).toMatchObject({ status: 'active', anchorOn: '2027-01-15' });
  });

  it('starting twice changes nothing', async () => {
    const { db, sub } = await started('2027-01-01');
    await startSubscription(db, sub.id, '2027-01-09');
    expect(await periods(db, sub.id)).toHaveLength(1);
    expect((await subNow(db, sub.id)).anchorOn).toBe('2027-01-01');
  });

  it('after months of downtime, every month is made, at the right price', async () => {
    const { db, sub } = await started('2027-01-01');
    await db.update(subscriptions).set({ nextMonthlyPence: 12000, nextIncludedMinutes: 300, nextExtraPence: 30 });
    expect(await rollPeriods(db, at('2027-04-10'))).toBe(3);
    expect((await periods(db, sub.id)).map((p) => [p.seq, p.monthlyPence, p.includedMinutes, p.extraPence]))
      .toEqual([[1, 9900, 300, 25], [2, 12000, 300, 30], [3, 12000, 300, 30], [4, 12000, 300, 30]]);
    expect(await subNow(db, sub.id)).toMatchObject({ monthlyPence: 12000, extraPence: 30, nextMonthlyPence: null, nextIncludedMinutes: null, nextExtraPence: null });
    expect(await rollPeriods(db, at('2027-04-10'))).toBe(0);
  });

  it('two runs at once make each month once', async () => {
    const { db, sub } = await started('2027-01-01');
    await Promise.all([rollPeriods(db, at('2027-04-10')), rollPeriods(db, at('2027-04-10'))]);
    expect(await periods(db, sub.id)).toHaveLength(4);
  });

  it('a plan told to end stops at the end of the paid month', async () => {
    const { db, biz, sub } = await started('2027-01-01');
    await db.update(subscriptions).set({ endsOn: '2027-02-01' });
    await rollPeriods(db, at('2027-01-31', '23:59'));
    expect((await subNow(db, sub.id)).status).toBe('active');
    await rollPeriods(db, at('2027-02-01', '00:00'));
    expect((await subNow(db, sub.id)).status).toBe('ended');
    expect(await periods(db, sub.id)).toHaveLength(1);
    expect(await currentPeriod(db, biz.id, at('2027-02-01'))).toBeNull();
  });

  it('one plan that cannot be moved on does not hold up the others', async () => {
    const { db } = await started('2027-01-01');
    const other = await seedSalon(db, 'other');
    const sub = await addPlan(db, other.biz.id);
    await startSubscription(db, sub.id, '2027-01-01');
    const [first] = await db.select({ id: subscriptions.id }).from(subscriptions).orderBy(asc(subscriptions.id));
    await breakRow(db, 'billing_periods', 'subscription_id', first.id);
    expect(await rollPeriods(db, at('2027-02-01'))).toBe(1);
  });

  it('knows the month a business is in', async () => {
    const { db, biz, sub } = await started('2027-01-01');
    await rollPeriods(db, at('2027-02-10'));
    expect((await currentPeriod(db, biz.id, at('2027-02-10')))?.period.startsOn).toBe('2027-02-01');
    expect((await currentPeriod(db, biz.id, at('2027-02-10')))?.sub.id).toBe(sub.id);
  });
});

describe('adding up a finished month', () => {
  const minutes = async (seconds: number) => {
    const x = await started('2027-01-01');
    await addCall(x.db, x.biz.id, null, { startedAt: at('2027-01-10'), durationSeconds: seconds });
    await closePeriods(x.db, at('2027-02-01', '00:00'));
    const [p] = await periods(x.db, x.sub.id);
    return [p.usedSeconds, p.extraMinutes, p.extrasPence];
  };
  it('works out the extras once the month is over', async () => {
    expect(await minutes(18000)).toEqual([18000, 0, 0]);
    expect(await minutes(18001)).toEqual([18001, 1, 25]);
    expect(await minutes(342 * 60)).toEqual([342 * 60, 42, 1050]);
  });

  it('only once it is over, and only once', async () => {
    const { db, biz, sub } = await started('2027-01-01');
    await addCall(db, biz.id, null, { startedAt: at('2027-01-10'), durationSeconds: 60 });
    expect(await closePeriods(db, at('2027-01-31', '23:59'))).toBe(0);
    expect(await closePeriods(db, at('2027-02-01', '00:00'))).toBe(1);
    await addCall(db, biz.id, null, { startedAt: at('2027-01-10'), durationSeconds: 60000 });
    expect(await closePeriods(db, at('2027-02-02'))).toBe(0);
    expect((await periods(db, sub.id))[0].usedSeconds).toBe(60);
  });

  it('waits for a call still going on at midnight', async () => {
    const { db, biz, sub } = await started('2027-01-01');
    const c = await addCall(db, biz.id, null, { startedAt: at('2027-01-31', '23:58'), durationSeconds: 0, status: 'in_progress', outcome: null });
    await addCall(db, biz.id, null, { startedAt: at('2027-02-01', '00:00'), durationSeconds: 0, status: 'in_progress', outcome: null });
    expect(await closePeriods(db, at('2027-02-01', '00:01'))).toBe(0);
    await db.update(calls).set({ status: 'ended', durationSeconds: 400, outcome: 'faq' }).where(eq(calls.id, c.id));
    expect(await closePeriods(db, at('2027-02-01', '00:05'))).toBe(1);
    expect((await periods(db, sub.id))[0].usedSeconds).toBe(400);
  });

  it('charges nothing extra for a trial', async () => {
    const { db, biz, sub } = await started('2027-01-01', { trialDays: 14 });
    await addCall(db, biz.id, null, { startedAt: at('2027-01-10'), durationSeconds: 600 * 60 });
    await closePeriods(db, at('2027-01-15'));
    expect((await periods(db, sub.id))[0]).toMatchObject({ usedSeconds: 36000, extraMinutes: 0, extrasPence: 0 });
  });
});
