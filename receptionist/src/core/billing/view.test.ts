import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { billingPeriods, businesses, invoices } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { addCall, addPlan, seedSalon } from '@/test/fixtures';
import type { SessionUser } from '../access';
import { listCalls } from '../calls';
import { ForbiddenError, NotFoundError } from '../errors';
import { updateCompany, getCompany } from './company';
import { closePeriods, rollPeriods } from './periods';
import { endPlan, setPlan } from './plans';
import { playPayment, testPayments } from './test-payments';
import { toMinutes } from './usage';
import { billingOverview, billingView, callCosts } from './view';

const founder: SessionUser = { id: 'f', role: 'founder', businessId: null };
const ownerOf = (businessId: string): SessionUser => ({ id: 'o', role: 'owner', businessId });
const at = (t: string) => new Date(`${t}:00Z`);
const minutes = (db: Db, businessId: string, on: string, n: number) => addCall(db, businessId, null, { startedAt: at(`${on}T10:00`), durationSeconds: n * 60 });

describe('the billing page', () => {
  it('shows the plan, this month and the bills', async () => {
    const db = await createTestDb();
    const { biz } = await seedSalon(db);
    await addPlan(db, biz.id);
    await playPayment(db, biz.id, 'sign-up', at('2026-12-01T10:00'));
    await minutes(db, biz.id, '2026-12-10', 342);
    await rollPeriods(db, at('2027-01-01T10:00'));
    await closePeriods(db, at('2027-01-01T10:00'));
    await playPayment(db, biz.id, 'paid', at('2027-01-01T10:01'));
    await minutes(db, biz.id, '2027-01-10', 241);
    const v = await billingView(db, ownerOf(biz.id), biz.id, at('2027-01-11T10:00'));
    expect(v).toMatchObject({
      status: 'Paid', plan: '£99 a month · 300 minutes included · 25p per extra minute', month: '1–31 January', used: 241, included: 300, resetsOn: '1 February', next: null, endsOn: null,
    });
    expect(v.invoices.map((i) => [i.date, i.total, i.status, i.extras])).toEqual([['1 Jan 2027', '£109.50', 'Paid', '42 extra minutes'], ['1 Dec 2026', '£99', 'Paid', null]]);
  });

  it('says what is about to change', async () => {
    const db = await createTestDb();
    const { biz } = await seedSalon(db);
    await addPlan(db, biz.id);
    await playPayment(db, biz.id, 'sign-up', at('2027-01-01T10:00'));
    const now = at('2027-01-11T10:00'), pay = testPayments();
    await setPlan(db, pay, founder, biz.id, { monthlyPence: 12000, includedMinutes: 300, extraPence: 25, trialDays: 0 }, now);
    expect((await billingView(db, ownerOf(biz.id), biz.id, now)).next).toBe('From 1 February: £120 a month · 300 minutes included · 25p per extra minute');
    await endPlan(db, pay, founder, biz.id, now);
    expect(await billingView(db, ownerOf(biz.id), biz.id, now)).toMatchObject({ next: null, endsOn: '31 January' });
  });

  it("staff cannot see billing, and an owner cannot see another business's", async () => {
    const db = await createTestDb();
    const { biz } = await seedSalon(db);
    await expect(billingView(db, { id: 's', role: 'staff', businessId: biz.id }, biz.id, new Date())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(billingView(db, ownerOf(crypto.randomUUID()), biz.id, new Date())).rejects.toBeInstanceOf(NotFoundError);
  });

  it('minutes match the calls page', async () => {
    const db = await createTestDb();
    const { biz } = await seedSalon(db);
    await addPlan(db, biz.id);
    await playPayment(db, biz.id, 'sign-up', at('2027-01-01T10:00'));
    for (const durationSeconds of [61, 192, 5]) await addCall(db, biz.id, null, { startedAt: at('2027-01-05T10:00'), durationSeconds });
    const shown = (await listCalls(db, biz.id, {})).rows.reduce((n, c) => n + c.durationSeconds, 0);
    expect((await billingView(db, founder, biz.id, at('2027-01-06T10:00'))).used).toBe(toMinutes(shown));
  });
});

describe("the founder's list", () => {
  it('puts problems first', async () => {
    const db = await createTestDb();
    const now = at('2027-01-11T10:00');
    const make = async (name: string, plan: Parameters<typeof addPlan>[2] | null = {}) => {
      const { biz } = await seedSalon(db, name);
      await db.update(businesses).set({ name }).where(eq(businesses.id, biz.id));
      if (plan) await addPlan(db, biz.id, plan);
      return biz.id;
    };
    const signUp = async (id: string) => { await playPayment(db, id, 'sign-up', at('2027-01-01T10:00')); return id; };
    await make('a-none', null);
    const ended = await signUp(await make('b-ended'));
    await endPlan(db, testPayments(), founder, ended, now, 'now');
    const paid = await signUp(await make('c-paid'));
    await signUp(await make('d-trial', { trialDays: 14 }));
    await make('e-waiting');
    const failed = await signUp(await make('f-failed'));
    await playPayment(db, failed, 'failed', now);
    await minutes(db, paid, '2027-01-05', 12);
    const list = await billingOverview(db, now);
    expect(list.map((b) => [b.name, b.status])).toEqual([
      ['f-failed', 'Payment failed'], ['e-waiting', 'Waiting for card'], ['d-trial', 'Trial'], ['c-paid', 'Paid'], ['a-none', 'No plan'], ['b-ended', 'Ended'],
    ]);
    expect(list[3]).toMatchObject({ used: 12, included: 300, paused: false, closed: false, plan: '£99 a month · 300 minutes included · 25p per extra minute' });
    expect(list[4]).toMatchObject({ plan: null, included: null });
  });

  it('a failed bill shows until it is paid, whatever else happened', async () => {
    const db = await createTestDb();
    const { biz } = await seedSalon(db);
    await addPlan(db, biz.id);
    await playPayment(db, biz.id, 'sign-up', at('2027-01-01T10:00'));
    await playPayment(db, biz.id, 'failed', at('2027-01-02T10:00'));
    await endPlan(db, testPayments(), founder, biz.id, at('2027-01-03T10:00'), 'now');
    expect((await billingOverview(db, at('2027-01-04T10:00')))[0].status).toBe('Payment failed');
    await db.update(invoices).set({ status: 'paid' });
    expect((await billingOverview(db, at('2027-01-04T10:00')))[0].status).toBe('Ended');
    expect(await db.select().from(billingPeriods)).toHaveLength(1);
  });
});

it("the founder's company is saved once, by the founder only", async () => {
  const db = await createTestDb();
  await updateCompany(db, founder, { name: ' Answered Ltd ', vatRegistered: false, callBacksAgreedOn: null });
  await updateCompany(db, founder, { name: 'Answered Ltd', vatRegistered: true, callBacksAgreedOn: null });
  expect(await getCompany(db)).toEqual({ name: 'Answered Ltd', vatRegistered: true, callBacksAgreedOn: null });
  await updateCompany(db, founder, { name: 'Answered Ltd', vatRegistered: true, callBacksAgreedOn: '2027-01-05' });
  expect((await getCompany(db)).callBacksAgreedOn).toBe('2027-01-05');
  await expect(updateCompany(db, founder, { name: 'A', vatRegistered: true, callBacksAgreedOn: '2027-02-31' })).rejects.toThrow('date');
  await expect(updateCompany(db, ownerOf('x'), { name: 'Mine', vatRegistered: false, callBacksAgreedOn: null })).rejects.toBeInstanceOf(ForbiddenError);
});

it('adds up what the calls cost us this month, and for each minute', async () => {
  const db = await createTestDb();
  const a = (await seedSalon(db, 'a')).biz.id, b = (await seedSalon(db, 'b')).biz.id;
  await addCall(db, a, null, { startedAt: at('2027-01-02T10:00'), durationSeconds: 120, costMicros: 300_000 });
  await addCall(db, a, null, { startedAt: at('2027-01-03T10:00'), durationSeconds: 60, costMicros: 60_000 });
  await addCall(db, a, null, { startedAt: at('2027-01-04T10:00'), durationSeconds: 600, costMicros: null }); // pretend
  await addCall(db, a, null, { startedAt: at('2026-12-31T10:00'), durationSeconds: 60, costMicros: 9_000_000 });
  await addCall(db, b, null, { startedAt: at('2027-01-04T10:00'), durationSeconds: 0, costMicros: 10_000 });
  const costs = await callCosts(db, { startsOn: '2027-01-01', endsOn: '2027-02-01' });
  expect(costs.get(a)).toEqual({ cents: 36, perMinuteCents: 12 });
  expect(costs.get(b)).toEqual({ cents: 1, perMinuteCents: null });
  expect((await billingOverview(db, at('2027-01-10T10:00'))).map((r) => r.cost)).toEqual([{ cents: 36, perMinuteCents: 12 }, { cents: 1, perMinuteCents: null }]);
});
