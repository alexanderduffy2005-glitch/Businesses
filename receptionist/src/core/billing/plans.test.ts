import { describe, it, expect, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { billingPeriods, messages, subscriptions } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { addCall, addPlan, seedSalon } from '@/test/fixtures';
import type { SessionUser } from '../access';
import { ForbiddenError } from '../errors';
import { ValidationError } from '../setup';
import type { Payments } from './payments';
import { closePeriods, extrasKey, rollPeriods, sendExtras } from './periods';
import { endPlan, liveSubscription, setPlan, type PlanInput } from './plans';
import { playPayment, testPayments } from './test-payments';

const founder: SessionUser = { id: 'f', role: 'founder', businessId: null };
const at = (t: string) => new Date(`${t}:00Z`);
const NOW = at('2027-01-10T10:00');
const PLAN: PlanInput = { monthlyPence: 9900, includedMinutes: 300, extraPence: 25, trialDays: 0 };
const DEARER = { ...PLAN, monthlyPence: 12000, extraPence: 30 };

const fake = () => ({ ...testPayments(), changePrice: vi.fn(async () => {}), addExtras: vi.fn(async () => {}), endPlan: vi.fn(async () => {}) }) satisfies Payments;

async function setup(plan: PlanInput | null = PLAN, signUp = true) {
  const db = await createTestDb();
  const { biz } = await seedSalon(db);
  const pay = fake();
  if (plan) await setPlan(db, pay, founder, biz.id, plan, at('2027-01-01T08:00'));
  if (plan && signUp) await playPayment(db, biz.id, 'sign-up', at('2027-01-01T09:00'));
  const set = (p: PlanInput, now = NOW) => setPlan(db, pay, founder, biz.id, p, now);
  const sub = async () => (await db.select().from(subscriptions).where(eq(subscriptions.businessId, biz.id)))[0];
  return { db, biz, pay, set, sub };
}
const emails = async (db: Db) => (await db.select().from(messages).where(eq(messages.kind, 'owner.price-change'))).length;

describe('setting a plan', () => {
  it('only the founder sets a plan, within sensible limits', async () => {
    const { db, biz, pay, set } = await setup(null);
    await expect(setPlan(db, pay, { id: 'o', role: 'owner', businessId: biz.id }, biz.id, PLAN, NOW)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(set({ ...PLAN, monthlyPence: 0 })).rejects.toThrow('Enter a monthly fee of at least £1');
    for (const bad of [{ includedMinutes: -1 }, { extraPence: 501 }, { trialDays: 91 }, { monthlyPence: 99.5 }]) await expect(set({ ...PLAN, ...bad })).rejects.toBeInstanceOf(ValidationError);
    expect(await liveSubscription(db, biz.id)).toBeNull();
  });

  it('before the owner has paid, changes apply straight away', async () => {
    const { db, set, sub, pay } = await setup(PLAN, false);
    await set({ ...DEARER, trialDays: 14 });
    expect(await sub()).toMatchObject({ status: 'awaiting', monthlyPence: 12000, extraPence: 30, trialDays: 14, nextMonthlyPence: null });
    expect(await db.select().from(subscriptions)).toHaveLength(1);
    expect(await emails(db)).toBe(0);
    expect(pay.changePrice).not.toHaveBeenCalled();
  });

  it('after that, they wait for the next billing month and the owner is told', async () => {
    const { db, set, sub, pay } = await setup();
    await set(DEARER);
    expect(await sub()).toMatchObject({ monthlyPence: 9900, extraPence: 25, nextMonthlyPence: 12000, nextIncludedMinutes: 300, nextExtraPence: 30 });
    const { providerSubscriptionId } = await sub();
    expect(pay.changePrice.mock.calls).toEqual([[{ providerSubscriptionId, monthlyPence: 12000, from: '2027-02-01' }]]);
    expect(await emails(db)).toBe(1);
    await set(DEARER);
    expect(await emails(db)).toBe(1);
    expect(pay.changePrice).toHaveBeenCalledTimes(1);
    await rollPeriods(db, at('2027-02-01T00:00'));
    expect(await sub()).toMatchObject({ monthlyPence: 12000, nextMonthlyPence: null });
  });

  it('changing back before then cancels the change, and only corrects an email that went', async () => {
    const { db, set, sub, pay } = await setup();
    await set(DEARER);
    await set(PLAN);
    expect(await sub()).toMatchObject({ monthlyPence: 9900, nextMonthlyPence: null, nextIncludedMinutes: null, nextExtraPence: null });
    expect(pay.changePrice).toHaveBeenLastCalledWith(expect.objectContaining({ monthlyPence: 9900 }));
    expect(await emails(db)).toBe(1);
    await set(DEARER);
    await db.update(messages).set({ status: 'sent' });
    await set(PLAN);
    expect(await emails(db)).toBe(3);
  });

  it('when the payments service refuses, nothing changes', async () => {
    const { db, set, sub, pay } = await setup();
    pay.changePrice.mockRejectedValueOnce(new Error('offline'));
    await expect(set(DEARER)).rejects.toThrow('offline');
    expect((await sub()).nextMonthlyPence).toBeNull();
    expect(await emails(db)).toBe(0);
  });

  it('knows which month it is even if the regular run has been down', async () => {
    const { set, pay } = await setup();
    await set(DEARER, at('2027-03-10T10:00'));
    expect(pay.changePrice).toHaveBeenCalledWith(expect.objectContaining({ from: '2027-04-01' }));
  });
});

describe('ending a plan', () => {
  const end = (x: Awaited<ReturnType<typeof setup>>, now = NOW, when?: 'now' | 'period-end') => endPlan(x.db, x.pay, founder, x.biz.id, now, when);

  it('waits for the paid month', async () => {
    const x = await setup();
    await x.set(DEARER);
    await end(x);
    expect(await x.sub()).toMatchObject({ status: 'active', endsOn: '2027-02-01', nextMonthlyPence: null });
    expect(x.pay.endPlan).toHaveBeenCalledWith({ providerSubscriptionId: (await x.sub()).providerSubscriptionId, when: 'period-end' });
    await expect(x.set(DEARER)).rejects.toThrow('This plan ends on 31 January. You can set up a new one after that.');
    await rollPeriods(x.db, at('2027-02-01T00:00'));
    expect(await liveSubscription(x.db, x.biz.id)).toBeNull();
    await x.set(DEARER, at('2027-02-02T10:00'));
    expect(await liveSubscription(x.db, x.biz.id)).toMatchObject({ status: 'awaiting', monthlyPence: 12000 });
  });

  it('ends at once before a card was entered', async () => {
    const x = await setup(PLAN, false);
    await end(x);
    expect((await x.sub()).status).toBe('ended');
    expect(x.pay.endPlan).not.toHaveBeenCalled();
    await end(x);
  });

  it('during a trial, nothing is ever charged', async () => {
    const x = await setup({ ...PLAN, trialDays: 14 });
    await end(x);
    await rollPeriods(x.db, at('2027-03-01T00:00'));
    expect((await x.sub()).status).toBe('ended');
    expect((await x.db.select().from(billingPeriods)).map((p) => p.seq)).toEqual([0]);
  });

  it('only the founder can', async () => {
    const x = await setup();
    await expect(endPlan(x.db, x.pay, { id: 'o', role: 'owner', businessId: x.biz.id }, x.biz.id, NOW)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("now still counts today's calls", async () => {
    const x = await setup();
    await end(x, at('2027-01-10T15:00'), 'now');
    expect((await x.sub()).status).toBe('ended');
    await addCall(x.db, x.biz.id, null, { startedAt: at('2027-01-10T16:00'), durationSeconds: 342 * 60 });
    expect(await closePeriods(x.db, at('2027-01-10T23:59'))).toBe(0);
    expect(await closePeriods(x.db, at('2027-01-11T00:00'))).toBe(1);
    await sendExtras(x.db, x.pay, at('2027-01-11T00:00'));
    expect(x.pay.addExtras).toHaveBeenCalledWith(expect.objectContaining({ pence: 1050, final: true, description: '42 extra minutes, 1–10 January, at 25p' }));
  });
});

describe('billing extra minutes', () => {
  async function january(minutes = 342) {
    const x = await setup();
    await addCall(x.db, x.biz.id, null, { startedAt: at('2027-01-10T10:00'), durationSeconds: minutes * 60 });
    const now = at('2027-02-01T00:01');
    await rollPeriods(x.db, now);
    await closePeriods(x.db, now);
    const [p] = await x.db.select().from(billingPeriods).where(eq(billingPeriods.startsOn, '2027-01-01'));
    return { ...x, now, p };
  }

  it('goes on the bill once', async () => {
    const x = await january();
    expect(await sendExtras(x.db, x.pay, x.now)).toBe(1);
    expect(x.pay.addExtras.mock.calls).toEqual([[{
      providerSubscriptionId: (await x.sub()).providerSubscriptionId, key: extrasKey(x.p.id), description: '42 extra minutes, 1–31 January, at 25p', pence: 1050, vat: false, final: false,
    }]]);
    expect(await sendExtras(x.db, x.pay, x.now)).toBe(0);
  });

  it('nothing is sent when there are none', async () => {
    const x = await january(300);
    expect(await sendExtras(x.db, x.pay, x.now)).toBe(0);
  });

  it('is tried again when the payments service is down, without holding up others', async () => {
    const x = await january();
    const other = await seedSalon(x.db, 'other');
    const sub = await addPlan(x.db, other.biz.id, { status: 'active', providerSubscriptionId: 'theirs' });
    await x.db.insert(billingPeriods).values({ businessId: other.biz.id, subscriptionId: sub.id, seq: 1, startsOn: '2027-01-01', endsOn: '2027-02-01', monthlyPence: 1, includedMinutes: 1, extraPence: 1, extraMinutes: 5, extrasPence: 5 });
    const mine = (await x.sub()).providerSubscriptionId;
    x.pay.addExtras.mockImplementation((async (r: { providerSubscriptionId: string }) => { if (r.providerSubscriptionId === mine) throw new Error('down'); }) as never);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sendExtras(x.db, x.pay, x.now)).toBe(1);
    quiet.mockRestore();
    x.pay.addExtras.mockReset();
    expect(await sendExtras(x.db, x.pay, x.now)).toBe(1);
    expect(x.pay.addExtras).toHaveBeenCalledWith(expect.objectContaining({ key: extrasKey(x.p.id), pence: 1050 }));
  });

  it("bills the last month's extras after the plan ends", async () => {
    const x = await setup();
    await addCall(x.db, x.biz.id, null, { startedAt: at('2027-01-10T10:00'), durationSeconds: 301 * 60 });
    await endPlan(x.db, x.pay, founder, x.biz.id, NOW);
    const now = at('2027-02-01T00:01');
    await rollPeriods(x.db, now); await closePeriods(x.db, now); await sendExtras(x.db, x.pay, now);
    expect(x.pay.addExtras).toHaveBeenCalledWith(expect.objectContaining({ description: '1 extra minute, 1–31 January, at 25p', final: true }));
  });
});
