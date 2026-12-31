import { beforeEach, describe, expect, it, vi } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { billingPeriods, invoices, subscriptions, type Business } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { addPlan, seedSalon } from '@/test/fixtures';
import { playPayment } from '@/core/billing/test-payments';
import { billingView, hasUnpaid } from '@/core/billing/view';
import { openPaymentPage, pretendPay } from './actions';

const NOW = new Date('2027-02-04T09:00:00Z');
let db: Db, business: Business;
const user = () => ({ id: 'o', role: 'owner' as const, businessId: business.id });
vi.mock('@/lib/session', () => ({ requireBusiness: async () => ({ db, business, user: user() }) }));
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`to ${to}`); }, notFound: () => { throw new Error('404'); } }));

const goesTo = async (p: Promise<void>) => p.then(() => 'nowhere', (e: Error) => e.message.replace(/^to /, ''));
const press = (what: string) => goesTo(pretendPay('salon', what));
const bills = async () => (await db.select().from(invoices).orderBy(asc(invoices.number))).map((b) => b.status);
const view = () => billingView(db, user(), business.id, NOW);

beforeEach(async () => {
  db = await createTestDb();
  business = (await seedSalon(db)).biz;
  await addPlan(db, business.id);
});

describe('the pretend Pay button', () => {
  it('pressed in two tabs at sign-up makes one bill', async () => {
    await press('sign-up'); await press('sign-up');
    expect(await bills()).toEqual(['paid']);
    expect(await db.select().from(billingPeriods)).toHaveLength(1);
  });

  it('pressed in two tabs for a failed bill pays only that bill', async () => {
    await press('sign-up');
    await playPayment(db, business.id, 'failed', NOW);
    const { unpaid } = await view();
    await press(unpaid!); await press(unpaid!);
    expect(await bills()).toEqual(['paid', 'paid']);
    expect((await view()).unpaid).toBeNull();
  });

  it("does nothing for another business's bill, or one that is not there", async () => {
    await press('sign-up');
    await playPayment(db, business.id, 'failed', NOW);
    const { unpaid } = await view(), mine = business;
    business = (await seedSalon(db, 'other')).biz;
    await press(unpaid!); await press('nonsense'); await press(crypto.randomUUID());
    business = mine;
    expect(await bills()).toEqual(['paid', 'failed']);
  });

  it('for a plan that was ended before it was paid makes no bill', async () => {
    await db.update(subscriptions).set({ status: 'ended' });
    await press('sign-up');
    expect(await bills()).toEqual([]);
  });
});

it('an unpaid bill can still be paid after the plan has ended', async () => {
  await press('sign-up');
  await playPayment(db, business.id, 'failed', NOW);
  await db.update(subscriptions).set({ status: 'ended', endsOn: '2027-02-05' }).where(eq(subscriptions.businessId, business.id));
  const v = await view();
  expect(v).toMatchObject({ plan: null, status: 'Payment failed', waiting: false });
  expect(await hasUnpaid(db, business.id)).toBe(true);
  expect(await goesTo(openPaymentPage('salon'))).toContain('test-payment');
  await press(v.unpaid!);
  expect((await view()).status).toBe('Ended');
  expect(await hasUnpaid(db, business.id)).toBe(false);
});

it('extra minutes not billed yet count as unpaid', async () => {
  await press('sign-up');
  await db.update(billingPeriods).set({ extrasPence: 1050, extraMinutes: 42 });
  expect(await hasUnpaid(db, business.id)).toBe(true);
});
