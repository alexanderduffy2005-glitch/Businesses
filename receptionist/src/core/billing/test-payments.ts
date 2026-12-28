/** Pretend payments: nobody is charged. The founder can play "pays" and "payment fails" to see what happens. */
import { and, count, eq, gt, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@/db/client';
import { billingPeriods, invoices, type InvoiceLine, type Subscription } from '@/db/schema';
import { getCompany } from './company';
import { applyPaymentEvent } from './events';
import { vatOn } from './money';
import type { InvoiceNews, PaymentEvent, Payments } from './payments';
import { extrasKey, extrasText, latestSubscription } from './periods';
import { checkSignature } from './webhook';

export const testMode = () => (process.env.PAYMENTS_MODE || 'test') === 'test';

const base = { id: z.string().min(1), at: z.coerce.date(), subscriptionId: z.string().uuid() };
const event = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('subscribed'), providerCustomerId: z.string().min(1), providerSubscriptionId: z.string().min(1) }),
  z.object({
    ...base, type: z.literal('invoice'),
    invoice: z.object({
      providerInvoiceId: z.string().min(1), number: z.string().nullable(), status: z.enum(['open', 'paid', 'failed', 'void']),
      lines: z.array(z.object({ description: z.string(), pence: z.number().int(), key: z.string().optional() })),
      vatPence: z.number().int(), totalPence: z.number().int(), issuedAt: z.coerce.date(), url: z.string().url().nullable(),
    }),
  }),
  z.object({ ...base, type: z.literal('ended') }),
]);

export const testPayments = (): Payments => ({
  name: 'test',
  startCheckout: async (r) => ({ url: `${r.returnUrl}/test-payment` }),
  cardPage: async (r) => ({ url: `${r.returnUrl}/test-payment` }),
  changePrice: async () => {},
  addExtras: async () => {},
  endPlan: async () => {},
  readEvent(rawBody, signature, now) {
    if (!checkSignature(rawBody, signature, process.env.PAYMENTS_WEBHOOK_SECRET, now)) return 'refused';
    try { return event.parse(JSON.parse(rawBody)); } catch { return null; }
  },
});

/** Pretends the owner signed up, or that their next bill was paid or refused. A failed bill is the next one until it is paid. */
export async function playPayment(db: Db, businessId: string, what: 'sign-up' | 'paid' | 'failed', now: Date): Promise<'done' | 'repeat' | 'ignored'> {
  if (!testMode()) throw new Error('Live payments are not available yet');
  const sub = await latestSubscription(db, businessId);
  if (!sub) return 'ignored';
  const send = (e: { id: string } & Partial<PaymentEvent>) => applyPaymentEvent(db, { ...e, at: now, subscriptionId: sub.id } as PaymentEvent);
  if (what === 'sign-up') {
    const signedUp = await send({ id: `test-evt-${sub.id}`, type: 'subscribed', providerCustomerId: `test-cus-${businessId}`, providerSubscriptionId: `test-sub-${sub.id}` });
    if (sub.trialDays > 0 || signedUp === 'ignored') return signedUp;
    return send({ id: `test-evt-${sub.id}-1-paid`, type: 'invoice', invoice: await nextBill(db, sub, 1, 'paid', now) });
  }
  if (sub.status === 'awaiting' || sub.status === 'trial') return 'ignored';
  const [{ n }] = await db.select({ n: count() }).from(invoices).where(and(eq(invoices.subscriptionId, sub.id), inArray(invoices.status, ['paid', 'void'])));
  const invoice = await nextBill(db, sub, Number(n) + 1, what, now);
  if (!invoice.lines.length) return 'ignored';
  return send({ id: `test-evt-${sub.id}-${Number(n) + 1}-${what}-${now.getTime()}`, type: 'invoice', invoice });
}

/** Pretends the owner paid one bill that had failed. Pressing it again does nothing. */
export async function payFailedBill(db: Db, businessId: string, invoiceId: string, now: Date): Promise<'done' | 'repeat' | 'ignored'> {
  if (!testMode()) throw new Error('Live payments are not available yet');
  if (!z.string().uuid().safeParse(invoiceId).success) return 'ignored';
  const [bill] = await db.select().from(invoices).where(and(eq(invoices.id, invoiceId), eq(invoices.businessId, businessId), eq(invoices.status, 'failed')));
  if (!bill?.subscriptionId) return 'ignored';
  return applyPaymentEvent(db, { id: `test-evt-${bill.id}-paid`, at: now, subscriptionId: bill.subscriptionId, type: 'invoice', invoice: { ...bill, status: 'paid' } });
}

/** The plan's n-th bill: the monthly fee while the plan runs, and any extra minutes not billed yet. */
async function nextBill(db: Db, sub: Subscription, n: number, status: InvoiceNews['status'], now: Date): Promise<InvoiceNews> {
  const providerInvoiceId = `test-${sub.id}-${n}`;
  const [sent] = await db.select().from(invoices).where(eq(invoices.providerInvoiceId, providerInvoiceId));
  if (sent) return { ...sent, status };
  const extras = await db.select().from(billingPeriods)
    .where(and(eq(billingPeriods.subscriptionId, sub.id), gt(billingPeriods.extrasPence, 0), isNull(billingPeriods.invoiceId)));
  const lines: InvoiceLine[] = [
    ...(sub.status === 'ended' ? [] : [{ description: 'Monthly fee', pence: sub.monthlyPence }]),
    ...extras.map((p) => ({ description: extrasText(p), pence: p.extrasPence!, key: extrasKey(p.id) })),
  ];
  const net = lines.reduce((sum, l) => sum + l.pence, 0);
  const vatPence = vatOn(net, (await getCompany(db)).vatRegistered);
  return { providerInvoiceId, number: `TEST-${n}`, status, lines, vatPence, totalPence: net + vatPence, issuedAt: now, url: null };
}
