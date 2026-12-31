import { afterEach, describe, it, expect, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { billingPeriods, businesses, company, invoices, paymentEvents, subscriptions, type InvoiceLine } from '@/db/schema';
import { breakRow, createTestDb } from '@/test/db';
import { addPlan, seedSalon } from '@/test/fixtures';
import { applyPaymentEvent } from './events';
import { getPayments, type InvoiceNews, type PaymentEvent } from './payments';
import { startSubscription } from './periods';
import { playPayment } from './test-payments';

afterEach(() => { vi.unstubAllEnvs(); });

const at = (t: string) => new Date(`${t}:00Z`);
let n = 0;
const subscribed = (subscriptionId: string, when: string, sub = 'sub_1', id = `evt_${n++}`): PaymentEvent =>
  ({ id, at: at(when), subscriptionId, type: 'subscribed', providerCustomerId: 'cus_1', providerSubscriptionId: sub });
const bill = (subscriptionId: string, when: string, status: InvoiceNews['status'], lines: InvoiceLine[] = [{ description: 'Monthly fee', pence: 9900 }], id = 'in_1'): PaymentEvent =>
  ({ id: `evt_${n++}`, at: at(when), subscriptionId, type: 'invoice', invoice: { providerInvoiceId: id, number: 'A-1', status, lines, vatPence: 0, totalPence: 9900, issuedAt: at('2027-01-04T09:00'), url: null } });

async function setup(opts = {}) {
  const db = await createTestDb();
  const { biz } = await seedSalon(db);
  return { db, biz, sub: await addPlan(db, biz.id, opts) };
}
const theBill = async (db: Db) => { const rows = await db.select().from(invoices); expect(rows).toHaveLength(1); return rows[0]; };
const theSub = async (db: Db) => (await db.select().from(subscriptions))[0];

describe('news from the payments service', () => {
  it('signing up starts the plan once, however many times the news arrives', async () => {
    const { db, sub } = await setup();
    const e = subscribed(sub.id, '2027-01-04T09:00');
    expect([await applyPaymentEvent(db, e), await applyPaymentEvent(db, e)]).toEqual(['done', 'repeat']);
    expect(await applyPaymentEvent(db, subscribed(sub.id, '2027-01-05T09:00', 'sub_2'))).toBe('ignored');
    expect(await theSub(db)).toMatchObject({ status: 'active', providerSubscriptionId: 'sub_1', providerCustomerId: 'cus_1', anchorOn: '2027-01-04' });
    expect(await db.select().from(billingPeriods)).toHaveLength(1);
  });

  it('a paid bill never goes back to failed', async () => {
    const { db, sub } = await setup();
    await applyPaymentEvent(db, bill(sub.id, '2027-01-04T10:05', 'paid'));
    expect(await applyPaymentEvent(db, bill(sub.id, '2027-01-04T10:00', 'failed'))).toBe('ignored');
    expect(await applyPaymentEvent(db, bill(sub.id, '2027-01-04T10:10', 'failed'))).toBe('ignored');
    expect((await theBill(db)).status).toBe('paid');
    await applyPaymentEvent(db, bill(sub.id, '2027-01-06T10:10', 'void'));
    expect((await theBill(db)).status).toBe('void');
  });

  it('failed then paid keeps when it first failed', async () => {
    const { db, sub } = await setup();
    await applyPaymentEvent(db, bill(sub.id, '2027-01-04T10:00', 'failed'));
    await applyPaymentEvent(db, bill(sub.id, '2027-01-06T10:00', 'failed'));
    await applyPaymentEvent(db, bill(sub.id, '2027-01-07T10:00', 'paid'));
    expect(await theBill(db)).toMatchObject({ status: 'paid', firstFailedAt: at('2027-01-04T10:00'), paidAt: at('2027-01-07T10:00'), businessName: 'Salon salon' });
  });

  it('older news does not overwrite newer', async () => {
    const { db, sub } = await setup();
    await applyPaymentEvent(db, bill(sub.id, '2027-01-04T10:05', 'open'));
    expect(await applyPaymentEvent(db, bill(sub.id, '2027-01-04T10:01', 'failed'))).toBe('ignored');
    expect((await theBill(db)).status).toBe('open');
  });

  it('a payment that arrives after later news still counts', async () => {
    const { db, sub } = await setup();
    await applyPaymentEvent(db, bill(sub.id, '2027-01-04T10:05', 'failed'));
    await applyPaymentEvent(db, bill(sub.id, '2027-01-04T10:05', 'paid'));
    expect((await theBill(db)).status).toBe('paid');
  });

  it('a bill that arrives before the sign-up news is kept', async () => {
    const { db, sub } = await setup();
    await applyPaymentEvent(db, bill(sub.id, '2027-01-04T09:01', 'paid'));
    await applyPaymentEvent(db, subscribed(sub.id, '2027-01-04T09:00'));
    expect((await theBill(db)).subscriptionId).toBe(sub.id);
    expect((await theSub(db)).status).toBe('active');
  });

  it("marks which month's extras a bill included", async () => {
    const { db, sub } = await setup();
    const other = await seedSalon(db, 'other');
    const theirs = await addPlan(db, other.biz.id);
    await startSubscription(db, sub.id, '2027-01-04');
    await startSubscription(db, theirs.id, '2027-01-04');
    const rows = await db.select().from(billingPeriods);
    await applyPaymentEvent(db, bill(sub.id, '2027-02-04T09:00', 'open', [...rows.map((p) => ({ description: 'Extra', pence: 25, key: `extras:${p.id}` })), { description: 'Odd', pence: 1, key: 'extras:nonsense' }]));
    const after = await db.select().from(billingPeriods);
    expect(after.find((p) => p.subscriptionId === sub.id)?.invoiceId).toBe((await theBill(db)).id);
    expect(after.find((p) => p.subscriptionId === theirs.id)?.invoiceId).toBeNull();
  });

  it('news about a plan we do not have is ignored, not an error', async () => {
    const { db } = await setup();
    expect(await applyPaymentEvent(db, bill(crypto.randomUUID(), '2027-01-04T09:01', 'paid'))).toBe('ignored');
    expect(await db.select().from(invoices)).toHaveLength(0);
  });

  it('news about a bill we kept still counts after its business has gone', async () => {
    const { db, biz, sub } = await setup();
    await applyPaymentEvent(db, bill(sub.id, '2027-01-04T10:00', 'failed'));
    await db.delete(businesses).where(eq(businesses.id, biz.id));
    expect(await applyPaymentEvent(db, bill(sub.id, '2027-01-07T10:00', 'paid'))).toBe('done');
    expect(await theBill(db)).toMatchObject({ status: 'paid', businessId: null, businessName: 'Salon salon' });
  });

  it('if applying fails, the same news can be sent again', async () => {
    const { db, sub } = await setup();
    await breakRow(db, 'invoices', 'provider_invoice_id', 'in_1');
    await expect(applyPaymentEvent(db, bill(sub.id, '2027-01-04T10:00', 'paid'))).rejects.toThrow();
    expect(await db.select().from(paymentEvents)).toHaveLength(0);
  });

  it('a plan the payments service ended stops today, counting today', async () => {
    const { db, sub } = await setup();
    await applyPaymentEvent(db, subscribed(sub.id, '2027-01-04T09:00'));
    await applyPaymentEvent(db, { id: 'evt_end', at: at('2027-02-10T15:00'), subscriptionId: sub.id, type: 'ended' });
    expect((await theSub(db)).status).toBe('ended');
    expect((await db.select().from(billingPeriods)).map((p) => [p.startsOn, p.endsOn]).sort()).toEqual([['2027-01-04', '2027-02-04'], ['2027-02-04', '2027-02-11']]);
  });
});

describe('pretend payments', () => {
  it('pressing Pay twice makes one plan and one bill', async () => {
    const { db, biz } = await setup();
    await Promise.all([playPayment(db, biz.id, 'sign-up', at('2027-01-04T09:00')), playPayment(db, biz.id, 'sign-up', at('2027-01-04T09:00'))]);
    await playPayment(db, biz.id, 'sign-up', at('2027-01-04T09:01'));
    expect(await theBill(db)).toMatchObject({ status: 'paid', totalPence: 9900, vatPence: 0 });
    expect(await db.select().from(billingPeriods)).toHaveLength(1);
  });

  it('adds VAT when the founder is registered', async () => {
    const { db, biz } = await setup();
    await db.insert(company).values({ vatRegistered: true });
    await playPayment(db, biz.id, 'sign-up', at('2027-01-04T09:00'));
    expect(await theBill(db)).toMatchObject({ totalPence: 11880, vatPence: 1980 });
  });

  it('a trial takes no payment', async () => {
    const { db, biz } = await setup({ trialDays: 14 });
    await playPayment(db, biz.id, 'sign-up', at('2027-01-04T09:00'));
    expect(await playPayment(db, biz.id, 'paid', at('2027-01-04T09:05'))).toBe('ignored');
    expect(await db.select().from(invoices)).toHaveLength(0);
    expect((await theSub(db)).status).toBe('trial');
  });

  it('the next bill can fail and then be paid, with any extra minutes on it', async () => {
    const { db, biz } = await setup();
    await playPayment(db, biz.id, 'sign-up', at('2027-01-04T09:00'));
    await db.update(billingPeriods).set({ usedSeconds: 342 * 60, extraMinutes: 42, extrasPence: 1050 });
    await playPayment(db, biz.id, 'failed', at('2027-02-04T09:00'));
    const second = async () => (await db.select().from(invoices).where(eq(invoices.status, 'paid'))).length;
    expect(await second()).toBe(1);
    await playPayment(db, biz.id, 'paid', at('2027-02-05T09:00'));
    expect(await second()).toBe(2);
    const bills = await db.select().from(invoices);
    expect(bills).toHaveLength(2);
    expect(bills.find((b) => b.firstFailedAt)).toMatchObject({ totalPence: 10950 });
    expect((await db.select().from(billingPeriods))[0].invoiceId).toBe(bills.find((b) => b.firstFailedAt)!.id);
  });

  it('refuses to run in any other mode', async () => {
    expect(getPayments().name).toBe('test');
    vi.stubEnv('PAYMENTS_MODE', 'live');
    expect(() => getPayments()).toThrow('Live payments are not available yet');
    const { db, biz } = await setup();
    await expect(playPayment(db, biz.id, 'sign-up', at('2027-01-04T09:00'))).rejects.toThrow('Live payments are not available yet');
  });
});
