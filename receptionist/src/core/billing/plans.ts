/** What a business pays: setting it up, changing it and ending it. Only the founder can. */
import { and, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@/db/client';
import { messages, subscriptions, type Subscription } from '@/db/schema';
import type { SessionUser } from '../access';
import { insertMessage } from '../notify/queue';
import { ValidationError, founderOnly, guard, parse } from '../setup';
import { localDate } from '../time';
import { lastDay } from './dates';
import { billingEmail } from './emails';
import { stopSubscription } from './events';
import type { Payments } from './payments';
import { lastPeriod, lockSubscription, rollSubscription } from './periods';

const planInput = z.object({
  monthlyPence: z.number().int().min(100, 'Enter a monthly fee of at least £1').max(1_000_000, 'Enter a monthly fee of at most £10,000'),
  includedMinutes: z.number().int().min(0, 'Enter the minutes included').max(100_000, 'Enter at most 100,000 minutes'),
  extraPence: z.number().int().min(0, 'Enter the price of an extra minute in pence').max(500, 'An extra minute can cost at most £5'),
  trialDays: z.number().int().min(0).max(90, 'A trial can last up to 90 days'),
});
export type PlanInput = z.infer<typeof planInput>;
type Prices = Pick<PlanInput, 'monthlyPence' | 'includedMinutes' | 'extraPence'>;

const same = (a: Prices, b: Prices) => a.monthlyPence === b.monthlyPence && a.includedMinutes === b.includedMinutes && a.extraPence === b.extraPence;

/** The prices waiting for the next billing month, if a change has been made. */
export const nextPrices = (s: Subscription): Prices | null => (s.nextMonthlyPence === null ? null
  : { monthlyPence: s.nextMonthlyPence, includedMinutes: s.nextIncludedMinutes!, extraPence: s.nextExtraPence! });

export async function liveSubscription(db: Db, businessId: string): Promise<Subscription | null> {
  const [s] = await db.select().from(subscriptions).where(and(eq(subscriptions.businessId, businessId), ne(subscriptions.status, 'ended')));
  return s ?? null;
}

/** The live plan with its billing months brought up to date, in case the regular run has been down. */
async function upToDate(db: Db, businessId: string, now: Date): Promise<Subscription | null> {
  const s = await liveSubscription(db, businessId);
  if (s) await db.transaction((tx) => rollSubscription(tx as unknown as Db, s.id, localDate(now)));
  return liveSubscription(db, businessId);
}

/** Sets a plan. Until the owner has entered a card it applies at once; after that, from the next billing month. */
export async function setPlan(db: Db, payments: Payments, actor: SessionUser, businessId: string, input: PlanInput, now: Date): Promise<Subscription> {
  founderOnly(actor);
  guard(actor, businessId);
  const plan = parse(planInput, input);
  const s = await upToDate(db, businessId, now);
  if (!s) return (await db.insert(subscriptions).values({ ...plan, businessId }).returning())[0];
  if (s.status === 'awaiting') {
    const [saved] = await db.update(subscriptions).set(plan).where(and(eq(subscriptions.id, s.id), eq(subscriptions.status, 'awaiting'))).returning();
    if (!saved) throw new ValidationError('The owner has just signed up. Reload the page and try again.');
    return saved;
  }
  if (s.endsOn) throw new ValidationError(`This plan ends on ${lastDay(s.endsOn)}. You can set up a new one after that.`);
  const { monthlyPence, includedMinutes, extraPence } = plan;
  const wanted: Prices = { monthlyPence, includedMinutes, extraPence };
  const planned = nextPrices(s) ?? s;
  if (same(wanted, planned)) return s;

  const from = (await lastPeriod(db, s.id))!.endsOn;
  // The payments service first: if it refuses, nothing here has changed. Telling it the same thing twice does no harm.
  if (wanted.monthlyPence !== planned.monthlyPence) await payments.changePrice({ providerSubscriptionId: s.providerSubscriptionId!, monthlyPence, from });
  const undo = same(wanted, s);
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    await lockSubscription(tx, s.id);
    const [saved] = await tx.update(subscriptions).set({
      nextMonthlyPence: undo ? null : monthlyPence, nextIncludedMinutes: undo ? null : includedMinutes, nextExtraPence: undo ? null : extraPence,
    }).where(eq(subscriptions.id, s.id)).returning();
    // One not sent yet will find that the price has changed and drop itself, so going back needs no email of its own.
    const told = await tx.select({ id: messages.id }).from(messages)
      .where(and(eq(messages.businessId, businessId), eq(messages.kind, 'owner.price-change'), eq(messages.status, 'sent'), sql`${messages.data}->>'from' = ${from}`)).limit(1);
    if (!undo || told.length) {
      const key = `price-change:${crypto.randomUUID()}`;
      await insertMessage(tx, { businessId, key, groupKey: key, audience: 'owner', channel: 'email', kind: 'owner.price-change', dueAt: now, data: { subscriptionId: s.id, ...wanted, from, undo } });
    }
    return saved;
  });
}

/** Ends the plan: at the end of the month already paid for, or today when the business is closing. */
export async function endPlan(db: Db, payments: Payments, actor: SessionUser, businessId: string, now: Date, when: 'now' | 'period-end' = 'period-end'): Promise<void> {
  founderOnly(actor);
  guard(actor, businessId);
  const s = await upToDate(db, businessId, now);
  if (!s) return;
  if (s.providerSubscriptionId) await payments.endPlan({ providerSubscriptionId: s.providerSubscriptionId, when });
  await db.transaction(async (t) => {
    const tx = t as unknown as Db;
    if (s.status === 'awaiting' || when === 'now') await stopSubscription(tx, s.id, localDate(now));
    else {
      await tx.update(subscriptions).set({ endsOn: (await lastPeriod(tx, s.id))!.endsOn, nextMonthlyPence: null, nextIncludedMinutes: null, nextExtraPence: null })
        .where(eq(subscriptions.id, s.id));
    }
  });
}

/** Emails the owner a link to their Billing page, where they enter their card. */
export async function sendPaymentLink(db: Db, actor: SessionUser, businessId: string, now: Date): Promise<void> {
  founderOnly(actor);
  guard(actor, businessId);
  const s = await liveSubscription(db, businessId);
  if (!s) throw new ValidationError('Save a plan first');
  if (s.status !== 'awaiting') throw new ValidationError('Payment is already set up');
  if (!(await billingEmail(db, businessId))) throw new ValidationError('Add an email address for the owner first');
  const key = `payment-link:${s.id}:${Math.floor(now.getTime() / 60_000)}`; // a double click sends one
  await insertMessage(db, { businessId, key, groupKey: key, audience: 'owner', channel: 'email', kind: 'owner.payment-link', dueAt: now });
}
