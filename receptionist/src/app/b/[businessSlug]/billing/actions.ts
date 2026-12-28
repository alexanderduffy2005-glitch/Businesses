'use server';
import { notFound, redirect } from 'next/navigation';
import { can } from '@/core/access';
import { getCompany } from '@/core/billing/company';
import { billingEmail } from '@/core/billing/emails';
import { getPayments } from '@/core/billing/payments';
import { latestSubscription } from '@/core/billing/periods';
import { payFailedBill, playPayment } from '@/core/billing/test-payments';
import { requireBusiness } from '@/lib/session';

async function billing(slug: string) {
  const r = await requireBusiness(slug);
  if (!can(r.user, 'viewBilling')) notFound();
  const payments = getPayments();
  // The pretend pages are on this site; a real payments service needs our full address to send people back to.
  const site = payments.name === 'test' ? '' : (process.env.PUBLIC_BASE_URL ?? '').replace(/\/+$/, '');
  return { ...r, payments, page: `/b/${r.business.slug}/billing`, returnUrl: `${site}/b/${r.business.slug}/billing` };
}

/** To the page where the owner enters a card, or changes the one they have. */
export async function openPaymentPage(slug: string): Promise<void> {
  const { db, business, payments, page, returnUrl } = await billing(slug);
  // A plan that has ended may still have a bill to pay.
  const sub = await latestSubscription(db, business.id);
  if (!sub || (sub.status === 'ended' && !sub.providerCustomerId)) redirect(page);
  const { url } = sub.providerCustomerId
    ? await payments.cardPage({ providerCustomerId: sub.providerCustomerId, returnUrl })
    : await payments.startCheckout({
      subscriptionId: sub.id, email: (await billingEmail(db, business.id)) ?? '', monthlyPence: sub.monthlyPence, trialDays: sub.trialDays, vat: (await getCompany(db)).vatRegistered, returnUrl,
    });
  redirect(url);
}

/** Test mode only: signs up, or "pays" the one failed bill the page showed. In a second tab, or pressed twice, it does nothing more. */
export async function pretendPay(slug: string, what: string): Promise<void> {
  const { db, business, page } = await billing(slug);
  if (what === 'sign-up') await playPayment(db, business.id, 'sign-up', new Date());
  else await payFailedBill(db, business.id, what, new Date());
  redirect(page);
}
