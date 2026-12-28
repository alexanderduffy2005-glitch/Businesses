/** Our own record of each billing month: when it runs, at what price, and what it came to. */
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { billingPeriods, calls, subscriptions, type BillingPeriod, type Subscription } from '@/db/schema';
import { each } from '../run';
import { addDays, localDate } from '../time';
import { getCompany } from './company';
import { addMonths, dateRange } from './dates';
import { perMinute } from './money';
import type { Payments } from './payments';
import { startedIn, toMinutes, usedSeconds } from './usage';

const prices = (s: Subscription) => ({ monthlyPence: s.monthlyPence, includedMinutes: s.includedMinutes, extraPence: s.extraPence });

/** The subscription, locked until the transaction ends. */
export async function lockSubscription(tx: Db, id: string): Promise<Subscription | undefined> {
  const [s] = await tx.select().from(subscriptions).where(eq(subscriptions.id, id)).for('update');
  return s;
}

/** The newest billing month of a subscription. */
export async function lastPeriod(db: Db, subscriptionId: string): Promise<BillingPeriod | undefined> {
  const [p] = await db.select().from(billingPeriods).where(eq(billingPeriods.subscriptionId, subscriptionId)).orderBy(desc(billingPeriods.startsOn)).limit(1);
  return p;
}

/** The business's plan, or its last one if that has ended. */
export async function latestSubscription(db: Db, businessId: string): Promise<Subscription | undefined> {
  const [s] = await db.select().from(subscriptions).where(eq(subscriptions.businessId, businessId))
    .orderBy(sql`${subscriptions.status} = 'ended'`, desc(subscriptions.createdAt)).limit(1);
  return s;
}

/** Names one month's extra minutes on a bill, so they are never added twice. */
export const extrasKey = (periodId: string) => `extras:${periodId}`;

/** "42 extra minutes, 1–31 January, at 25p". */
export const extrasText = (p: BillingPeriod) =>
  `${p.extraMinutes} extra minute${p.extraMinutes === 1 ? '' : 's'}, ${dateRange(p.startsOn, p.endsOn)}, at ${perMinute(p.extraPence)}`;

/** The card has been entered: the trial starts, or the first paid month if there is none. Does nothing the second time. */
export async function startSubscription(db: Db, subscriptionId: string, on: string): Promise<void> {
  await db.transaction(async (tx) => {
    const s = await lockSubscription(tx as unknown as Db, subscriptionId);
    if (s?.status !== 'awaiting') return;
    const trial = s.trialDays > 0;
    const anchorOn = trial ? addDays(on, s.trialDays) : on;
    await tx.update(subscriptions).set({ status: trial ? 'trial' : 'active', anchorOn }).where(eq(subscriptions.id, s.id));
    await tx.insert(billingPeriods).values({
      businessId: s.businessId, subscriptionId: s.id, seq: trial ? 0 : 1, startsOn: on, endsOn: trial ? anchorOn : addMonths(anchorOn, 1), ...prices(s),
    }).onConflictDoNothing();
  });
}

/** Adds every month of one plan that has begun by `today`, or ends the plan. Returns how many were added. */
export async function rollSubscription(tx: Db, subscriptionId: string, today: string): Promise<number> {
  let s = await lockSubscription(tx, subscriptionId);
  let added = 0;
  while (s && (s.status === 'trial' || s.status === 'active')) {
    const last = await lastPeriod(tx, s.id);
    if (!last || last.endsOn > today) break;
    if (s.endsOn && last.endsOn >= s.endsOn) {
      await tx.update(subscriptions).set({ status: 'ended' }).where(eq(subscriptions.id, s.id));
      break;
    }
    [s] = await tx.update(subscriptions).set({
      status: 'active',
      monthlyPence: s.nextMonthlyPence ?? s.monthlyPence, includedMinutes: s.nextIncludedMinutes ?? s.includedMinutes, extraPence: s.nextExtraPence ?? s.extraPence,
      nextMonthlyPence: null, nextIncludedMinutes: null, nextExtraPence: null,
    }).where(eq(subscriptions.id, s.id)).returning();
    const seq = last.seq + 1;
    await tx.insert(billingPeriods).values({
      businessId: s.businessId, subscriptionId: s.id, seq, startsOn: last.endsOn, endsOn: addMonths(s.anchorOn!, seq), ...prices(s),
    }).onConflictDoNothing();
    added++;
  }
  return added;
}

/** Starts every billing month now due. Safe after any amount of downtime. */
export async function rollPeriods(db: Db, now: Date): Promise<number> {
  const rows = await db.select({ id: subscriptions.id }).from(subscriptions).where(inArray(subscriptions.status, ['trial', 'active']));
  let added = 0;
  await each('billing month for plan', rows, async (r) => {
    added += await db.transaction((tx) => rollSubscription(tx as unknown as Db, r.id, localDate(now)));
  });
  return added;
}

/** Adds up every month that is over: minutes used, and what the extra ones cost. A trial's cost nothing. */
export async function closePeriods(db: Db, now: Date): Promise<number> {
  const rows = await db.select().from(billingPeriods).where(and(isNull(billingPeriods.extrasPence), lte(billingPeriods.endsOn, localDate(now))));
  let closed = 0;
  await each('adding up billing month', rows, async (p) => {
    // A call that began before midnight belongs to this month, and we don't yet know how long it will be.
    const [talking] = await db.select({ id: calls.id }).from(calls).where(and(startedIn(p.businessId, p), eq(calls.status, 'in_progress'))).limit(1);
    if (talking) return;
    const used = await usedSeconds(db, p.businessId, p);
    const extraMinutes = p.seq === 0 ? 0 : Math.max(0, toMinutes(used) - p.includedMinutes);
    const done = await db.update(billingPeriods).set({ usedSeconds: used, extraMinutes, extrasPence: extraMinutes * p.extraPence })
      .where(and(eq(billingPeriods.id, p.id), isNull(billingPeriods.extrasPence))).returning({ id: billingPeriods.id });
    closed += done.length;
  });
  return closed;
}

/** Puts finished months' extra minutes on the bill, each under its own key so that trying again never adds them twice. */
export async function sendExtras(db: Db, payments: Payments, now: Date): Promise<number> {
  const rows = await db.select({ id: billingPeriods.id, p: billingPeriods, sub: subscriptions }).from(billingPeriods)
    .innerJoin(subscriptions, eq(subscriptions.id, billingPeriods.subscriptionId))
    .where(and(gt(billingPeriods.extrasPence, 0), isNull(billingPeriods.extrasSentAt), isNotNull(subscriptions.providerSubscriptionId)));
  const { vatRegistered: vat } = await getCompany(db);
  let sent = 0;
  await each('extra minutes for billing month', rows, async ({ p, sub }) => {
    await payments.addExtras({
      providerSubscriptionId: sub.providerSubscriptionId!, key: extrasKey(p.id), description: extrasText(p), pence: p.extrasPence!, vat, final: sub.status === 'ended',
    });
    await db.update(billingPeriods).set({ extrasSentAt: now }).where(eq(billingPeriods.id, p.id));
    sent++;
  });
  return sent;
}

/** The plan in use and the month it is in; null when there is none or it has not started. */
export async function currentPeriod(db: Db, businessId: string, now: Date): Promise<{ sub: Subscription; period: BillingPeriod } | null> {
  const [row] = await db.select({ sub: subscriptions, period: billingPeriods }).from(billingPeriods)
    .innerJoin(subscriptions, eq(subscriptions.id, billingPeriods.subscriptionId))
    .where(and(eq(subscriptions.businessId, businessId), ne(subscriptions.status, 'ended'), lte(billingPeriods.startsOn, localDate(now))))
    .orderBy(desc(billingPeriods.startsOn)).limit(1);
  return row ?? null;
}
