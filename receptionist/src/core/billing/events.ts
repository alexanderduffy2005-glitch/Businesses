/** Applies news from the payments service. It may come twice or out of order, so each piece counts once and old news never wins. */
import { and, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { billingPeriods, businesses, invoices, paymentEvents, subscriptions, type Invoice } from '@/db/schema';
import { addDays, localDate } from '../time';
import type { InvoiceNews, PaymentEvent } from './payments';
import { extrasKey, lastPeriod, lockSubscription, rollSubscription, startSubscription } from './periods';

export async function applyPaymentEvent(db: Db, e: PaymentEvent): Promise<'done' | 'repeat' | 'ignored'> {
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const [fresh] = await tx.insert(paymentEvents).values({ id: e.id, type: e.type }).onConflictDoNothing().returning();
    if (!fresh) return 'repeat';
    const sub = await lockSubscription(tx, e.subscriptionId);
    if (e.type === 'invoice') return applyInvoice(tx, sub, e.invoice, e.at);
    if (!sub) return 'ignored';
    if (e.type === 'subscribed') {
      if (sub.status !== 'awaiting') {
        if (sub.providerSubscriptionId !== e.providerSubscriptionId) console.error(`plan ${sub.id} was signed up for twice: ${e.providerSubscriptionId} is not in use`);
        return 'ignored';
      }
      await tx.update(subscriptions).set({ providerCustomerId: e.providerCustomerId, providerSubscriptionId: e.providerSubscriptionId }).where(eq(subscriptions.id, sub.id));
      await startSubscription(tx, sub.id, localDate(e.at));
      return 'done';
    }
    return stopSubscription(tx, sub.id, localDate(e.at));
  });
}

/** Ends a plan today: the month it is in stops tonight, so today's calls still count. */
export async function stopSubscription(tx: Db, subscriptionId: string, today: string): Promise<'done' | 'ignored'> {
  await rollSubscription(tx, subscriptionId, today);
  const sub = await lockSubscription(tx, subscriptionId);
  if (!sub || sub.status === 'ended') return 'ignored';
  const last = await lastPeriod(tx, sub.id);
  const endsOn = addDays(today, 1);
  if (last && last.endsOn > endsOn) await tx.update(billingPeriods).set({ endsOn }).where(eq(billingPeriods.id, last.id));
  await tx.update(subscriptions).set({ status: 'ended', endsOn }).where(eq(subscriptions.id, sub.id));
  return 'done';
}

const settled = (s: Invoice['status']) => s === 'paid' || s === 'void';
const RANK = { open: 0, failed: 1, paid: 2, void: 3 };

/** A paid bill can only be cancelled after that. Otherwise the newest news wins; of two at the same moment, the later stage. */
function isNews(now: Invoice, next: InvoiceNews, at: Date): boolean {
  if (settled(now.status) || settled(next.status)) return RANK[next.status] > RANK[now.status];
  return at > now.lastEventAt || (at.getTime() === now.lastEventAt.getTime() && RANK[next.status] > RANK[now.status]);
}

type Sub = { id: string; businessId: string } | undefined;

async function applyInvoice(tx: Db, sub: Sub, n: InvoiceNews, at: Date): Promise<'done' | 'ignored'> {
  const [known] = await tx.select().from(invoices).where(eq(invoices.providerInvoiceId, n.providerInvoiceId)).for('update');
  // A bill outlives its business, so its news still counts once the plan has gone.
  if (known ? !isNews(known, n, at) : !sub) return 'ignored';
  const values = {
    number: n.number, status: n.status, lines: n.lines, vatPence: n.vatPence, totalPence: n.totalPence, issuedAt: n.issuedAt, url: n.url, lastEventAt: at,
    ...(n.status === 'paid' ? { paidAt: at } : {}),
    ...(n.status === 'failed' && !known?.firstFailedAt ? { firstFailedAt: at } : {}),
  };
  let id = known?.id;
  if (known) {
    await tx.update(invoices).set(values).where(eq(invoices.id, known.id));
  } else {
    const [b] = await tx.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, sub!.businessId));
    [{ id }] = await tx.insert(invoices).values({ ...values, providerInvoiceId: n.providerInvoiceId, businessId: sub!.businessId, businessName: b.name, subscriptionId: sub!.id }).returning({ id: invoices.id });
  }
  if (!sub) return 'done';
  const keys = new Set(n.lines.flatMap((l) => l.key ?? []));
  const months = await tx.select({ id: billingPeriods.id }).from(billingPeriods).where(eq(billingPeriods.subscriptionId, sub.id));
  for (const m of months.filter((m) => keys.has(extrasKey(m.id)))) {
    await tx.update(billingPeriods).set({ invoiceId: id }).where(and(eq(billingPeriods.id, m.id), eq(billingPeriods.subscriptionId, sub.id)));
  }
  return 'done';
}
