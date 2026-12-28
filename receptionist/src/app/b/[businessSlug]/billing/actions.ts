'use server';
import { notFound, redirect } from 'next/navigation';
import { can } from '@/core/access';
import { getCompany } from '@/core/billing/company';
import { billingEmail } from '@/core/billing/emails';
import { getPayments } from '@/core/billing/payments';
import { liveSubscription } from '@/core/billing/plans';
import { playPayment } from '@/core/billing/test-payments';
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
  const sub = await liveSubscription(db, business.id);
  if (!sub) redirect(page);
  const { url } = sub.providerCustomerId
    ? await payments.cardPage({ providerCustomerId: sub.providerCustomerId, returnUrl })
    : await payments.startCheckout({
      subscriptionId: sub.id, email: (await billingEmail(db, business.id)) ?? '', monthlyPence: sub.monthlyPence, trialDays: sub.trialDays, vat: (await getCompany(db)).vatRegistered, returnUrl,
    });
  redirect(url);
}

/** Test mode only: "pays" whatever is waiting to be paid. */
export async function pretendPay(slug: string): Promise<void> {
  const { db, business, page } = await billing(slug);
  const sub = await liveSubscription(db, business.id);
  await playPayment(db, business.id, sub?.status === 'awaiting' ? 'sign-up' : 'paid', new Date());
  redirect(page);
}
