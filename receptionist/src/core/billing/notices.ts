/** Which billing emails are due. Each has its own key, so looking every minute sends it once. */
import { and, asc, eq, gt, isNotNull, lte } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { billingPeriods, invoices, subscriptions, users } from '@/db/schema';
import { insertMessage } from '../notify/queue';
import type { BillingKind } from '../notify/types';
import { each } from '../run';
import { localDate } from '../time';
import { toMinutes, usedSeconds } from './usage';

const DAY = 86_400_000;
/** Days after a payment first failed when the owner is asked again. */
const CHASE_DAYS = [14, 7, 0];

async function queue(db: Db, now: Date, m: { businessId: string; key: string; kind: BillingKind; audience?: 'owner' | 'founder'; data: Record<string, unknown> }) {
  return insertMessage(db, { audience: 'owner', ...m, groupKey: m.key, channel: 'email', dueAt: now });
}

export async function queueBillingNotices(db: Db, now: Date): Promise<number> {
  const today = localDate(now);
  let n = 0;
  const months = await db.select({ id: billingPeriods.id, p: billingPeriods }).from(billingPeriods).innerJoin(subscriptions, eq(subscriptions.id, billingPeriods.subscriptionId))
    .where(and(eq(subscriptions.status, 'active'), gt(billingPeriods.seq, 0), gt(billingPeriods.includedMinutes, 0), lte(billingPeriods.startsOn, today), gt(billingPeriods.endsOn, today)));
  await each('minutes notice for billing month', months, async ({ p }) => {
    const used = toMinutes(await usedSeconds(db, p.businessId, p));
    const level = used >= p.includedMinutes ? 100 : used * 100 >= p.includedMinutes * 80 ? 80 : null;
    if (level && await queue(db, now, { businessId: p.businessId, key: `minutes:${p.id}:${level}`, kind: `owner.minutes-${level}`, data: { periodId: p.id } })) n++;
  });

  const unpaid = await db.select().from(invoices).where(and(eq(invoices.status, 'failed'), isNotNull(invoices.businessId), isNotNull(invoices.firstFailedAt)));
  const founders = unpaid.length ? await db.select().from(users).where(eq(users.role, 'founder')).orderBy(asc(users.createdAt)) : [];
  await each('payment notice for bill', unpaid, async (i) => {
    const stage = CHASE_DAYS.find((d) => now.getTime() - i.firstFailedAt!.getTime() >= d * DAY);
    if (stage === undefined) return;
    const about = { businessId: i.businessId!, data: { invoiceId: i.id } };
    if (await queue(db, now, { ...about, key: `payment-failed:${i.id}:${stage}:owner`, kind: 'owner.payment-failed' })) n++;
    for (const f of founders) {
      if (await queue(db, now, { ...about, key: `payment-failed:${i.id}:${stage}:${f.id}`, kind: 'founder.payment-failed', audience: 'founder', data: { ...about.data, to: f.email } })) n++;
    }
  });
  return n;
}
