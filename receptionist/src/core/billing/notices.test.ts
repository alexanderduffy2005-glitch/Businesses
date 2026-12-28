import { beforeEach, describe, it, expect } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { billingPeriods, businesses, company, invoices, messages, users, type Message } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { addCall, addPlan, seedSalon } from '@/test/fixtures';
import type { SessionUser } from '../access';
import { sendDue } from '../notify/send';
import { testSenders } from '../notify/senders';
import { queueBillingNotices } from './notices';
import { rollPeriods, startSubscription } from './periods';
import { sendPaymentLink, setPlan } from './plans';
import { playPayment, testPayments } from './test-payments';

const founder: SessionUser = { id: 'f', role: 'founder', businessId: null };
const at = (t: string) => new Date(`${t}:00Z`);
let db: Db, s: Awaited<ReturnType<typeof seedSalon>>;
beforeEach(async () => {
  db = await createTestDb();
  s = await seedSalon(db);
  await db.update(businesses).set({ notifyEmail: 'owner@salon.test' });
  await db.insert(users).values({ email: 'founder@us.test', name: 'Fo', role: 'founder', passwordHash: 'x' });
});

async function send(now: Date): Promise<Message[]> {
  const before = new Set((await db.select({ id: messages.id }).from(messages).where(eq(messages.status, 'sent'))).map((m) => m.id));
  await sendDue(db, testSenders(), now, 'https://app.test/');
  return (await db.select().from(messages).where(eq(messages.status, 'sent')).orderBy(asc(messages.audience))).filter((m) => !before.has(m.id));
}
/** Queues what is due, sends it, and returns the subjects. */
const run = async (now: Date) => { await queueBillingNotices(db, now); return (await send(now)).map((m) => `${m.to}: ${m.subject}`); };
const use = (minutes: number, on = '2027-01-10') => addCall(db, s.biz.id, null, { startedAt: at(`${on}T10:00`), durationSeconds: minutes * 60 });

describe('minutes', () => {
  beforeEach(async () => { await startSubscription(db, (await addPlan(db, s.biz.id)).id, '2027-01-01'); });

  it('tells the owner at 80% and 100%, once each a month', async () => {
    await use(239);
    expect(await run(at('2027-01-11T10:00'))).toEqual([]);
    await use(1);
    expect(await run(at('2027-01-11T11:00'))).toEqual(["owner@salon.test: You've used 240 of your 300 minutes"]);
    expect(await run(at('2027-01-11T12:00'))).toEqual([]);
    await use(60);
    expect(await run(at('2027-01-12T10:00'))).toEqual(["owner@salon.test: You've used all 300 of your minutes"]);
    const [m] = await db.select().from(messages).where(eq(messages.kind, 'owner.minutes-100'));
    expect(m.text).toContain('25p');
    expect(m.text).toContain('still answered');
    expect(m.text).toContain('https://app.test/b/salon/billing');
    await rollPeriods(db, at('2027-02-01T00:00'));
    expect(await run(at('2027-02-01T10:00'))).toEqual([]);
    await use(240, '2027-02-02');
    expect(await run(at('2027-02-03T10:00'))).toEqual(["owner@salon.test: You've used 240 of your 300 minutes"]);
  });

  it('says it once when both are passed together', async () => {
    await use(310);
    expect(await run(at('2027-01-11T10:00'))).toEqual(["owner@salon.test: You've used all 300 of your minutes"]);
  });

  it("does not send last month's news in the new month", async () => {
    await use(240);
    await queueBillingNotices(db, at('2027-01-31T23:59'));
    expect(await send(at('2027-02-01T10:00'))).toEqual([]);
  });

  it('says nothing when no minutes are included', async () => {
    await db.update(billingPeriods).set({ includedMinutes: 0 });
    await use(10);
    expect(await run(at('2027-01-11T10:00'))).toEqual([]);
  });
});

it('says nothing about minutes in a trial', async () => {
  await startSubscription(db, (await addPlan(db, s.biz.id, { trialDays: 14 })).id, '2027-01-01');
  await use(500);
  expect(await run(at('2027-01-11T10:00'))).toEqual([]);
});

describe('a failed payment', () => {
  const failOn = async (when: string) => {
    await addPlan(db, s.biz.id);
    await playPayment(db, s.biz.id, 'sign-up', at('2026-12-04T10:00'));
    await playPayment(db, s.biz.id, 'failed', at(when));
  };
  const both = ["owner@salon.test: Your payment of £99 didn't go through", 'founder@us.test: Payment failed: Salon salon, £99'];

  it('is chased on day 0, 7 and 14, and the founder is told each time', async () => {
    await failOn('2027-01-04T10:00');
    expect(await run(at('2027-01-04T10:01'))).toEqual(both);
    const [m] = await db.select().from(messages).where(eq(messages.kind, 'owner.payment-failed'));
    expect(m.text).toContain('Your phone line is still working');
    expect(await run(at('2027-01-11T09:59'))).toEqual([]);
    expect(await run(at('2027-01-11T10:00'))).toEqual(both);
    expect(await run(at('2027-01-18T10:00'))).toEqual(both);
    expect(await run(at('2027-01-25T10:00'))).toEqual([]);
  });

  it('stops once it is paid, even for an email already waiting', async () => {
    await failOn('2027-01-04T10:00');
    await run(at('2027-01-04T10:01'));
    await queueBillingNotices(db, at('2027-01-11T10:00'));
    await playPayment(db, s.biz.id, 'paid', at('2027-01-11T10:01'));
    expect(await run(at('2027-01-11T10:02'))).toEqual([]);
    expect((await db.select().from(messages).where(eq(messages.status, 'skipped'))).map((m) => m.error)).toEqual(['It has been paid', 'It has been paid']);
    expect(await run(at('2027-01-18T10:00'))).toEqual([]);
  });

  it('after an outage sends only the latest reminder', async () => {
    await failOn('2027-01-04T10:00');
    expect(await run(at('2027-01-12T10:00'))).toEqual(both);
    expect(await db.select().from(messages)).toHaveLength(2);
  });

  it("goes to the owner's login when no address is set, even with job-sheet emails off", async () => {
    await db.update(businesses).set({ notifyEmail: null, notificationPrefs: { sms: false, email: false, weeklyReport: false } });
    await db.insert(users).values({ email: 'olu@salon.test', name: 'Olu', role: 'owner', businessId: s.biz.id, passwordHash: 'x' });
    await failOn('2027-01-04T10:00');
    expect((await run(at('2027-01-04T10:01')))[0]).toMatch(/^olu@salon\.test: /);
  });

  it('with nobody to email, the founder is still told and nothing breaks', async () => {
    await db.update(businesses).set({ notifyEmail: null });
    await failOn('2027-01-04T10:00');
    expect(await run(at('2027-01-04T10:01'))).toEqual([both[1]]);
    const [m] = await db.select().from(messages).where(eq(messages.kind, 'founder.payment-failed'));
    expect(m.text).toContain('no email address for the owner');
  });

  it('gives the full amount, with VAT', async () => {
    await db.insert(company).values({ name: 'Answered Ltd', vatRegistered: true });
    await failOn('2027-01-04T10:00');
    expect((await db.select().from(invoices)).map((i) => i.totalPence)).toEqual([11880, 11880]);
    expect((await run(at('2027-01-04T10:01')))[0]).toContain('£118.80');
  });
});

describe('the payment link', () => {
  it('needs an address, and can be sent again', async () => {
    await addPlan(db, s.biz.id);
    await db.update(businesses).set({ notifyEmail: null });
    await expect(sendPaymentLink(db, founder, s.biz.id, at('2027-01-04T10:00'))).rejects.toThrow('Add an email address for the owner first');
    await db.update(businesses).set({ notifyEmail: 'owner@salon.test' });
    await sendPaymentLink(db, founder, s.biz.id, at('2027-01-04T10:00'));
    await sendPaymentLink(db, founder, s.biz.id, at('2027-01-04T10:00'));
    const [m, ...rest] = await send(at('2027-01-04T10:01'));
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ to: 'owner@salon.test', subject: 'Set up payment for your AI receptionist' });
    expect(m.text).toContain('£99 a month · 300 minutes included · 25p per extra minute');
    expect(m.text).toContain('https://app.test/b/salon/billing');
    await sendPaymentLink(db, founder, s.biz.id, at('2027-01-05T10:00'));
    expect(await send(at('2027-01-05T10:01'))).toHaveLength(1);
  });

  it('mentions VAT only when it is charged', async () => {
    await db.insert(company).values({ vatRegistered: true });
    await addPlan(db, s.biz.id);
    await sendPaymentLink(db, founder, s.biz.id, at('2027-01-04T10:00'));
    expect((await send(at('2027-01-04T10:01')))[0].text).toContain('£99 + VAT');
  });

  it('is only for a plan waiting for a card', async () => {
    await expect(sendPaymentLink(db, founder, s.biz.id, at('2027-01-04T10:00'))).rejects.toThrow('Save a plan first');
    await addPlan(db, s.biz.id);
    await sendPaymentLink(db, founder, s.biz.id, at('2027-01-04T10:00'));
    await playPayment(db, s.biz.id, 'sign-up', at('2027-01-04T10:00'));
    expect(await send(at('2027-01-04T10:01'))).toEqual([]);
    await expect(sendPaymentLink(db, founder, s.biz.id, at('2027-01-04T10:02'))).rejects.toThrow('already set up');
  });
});

describe('a price change', () => {
  const plan = { monthlyPence: 9900, includedMinutes: 300, extraPence: 25, trialDays: 0 };
  const set = (monthlyPence: number, when: string) => setPlan(db, testPayments(), founder, s.biz.id, { ...plan, monthlyPence }, at(when));
  beforeEach(async () => { await addPlan(db, s.biz.id); await playPayment(db, s.biz.id, 'sign-up', at('2027-01-01T10:00')); });

  it('is announced with the date and both prices', async () => {
    await set(12000, '2027-01-10T10:00');
    const [m] = await send(at('2027-01-10T10:01'));
    expect(m.subject).toBe('Your plan changes on 1 February');
    expect(m.text).toContain('£120 a month');
    expect(m.text).toContain('£99 a month');
  });

  it('is not announced once undone, or replaced by another', async () => {
    await set(12000, '2027-01-10T10:00');
    await set(13000, '2027-01-10T10:01');
    expect((await send(at('2027-01-10T10:02'))).map((m) => m.text)).toEqual([expect.stringContaining('£130 a month')]);
    expect((await db.select().from(messages).where(eq(messages.status, 'skipped'))).map((m) => m.error)).toEqual(['The price has changed since']);
  });

  it('is corrected if it was announced and then undone', async () => {
    await set(12000, '2027-01-10T10:00');
    await send(at('2027-01-10T10:01'));
    await set(9900, '2027-01-11T10:00');
    const [m] = await send(at('2027-01-11T10:01'));
    expect(m.subject).toBe("Your plan isn't changing after all");
    expect(m.text).toContain('£99 a month');
  });
});
