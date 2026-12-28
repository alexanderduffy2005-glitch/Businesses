import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can } from '@/core/access';
import { testMode } from '@/core/billing/test-payments';
import { billingView } from '@/core/billing/view';
import { requireBusiness } from '@/lib/session';
import { pretendPay } from '../actions';

/** Stands in for the payments service's own page. */
export default async function TestPaymentPage({ params }: { params: Promise<{ businessSlug: string }> }) {
  const { businessSlug } = await params;
  const { db, business, user } = await requireBusiness(businessSlug);
  if (!can(user, 'viewBilling') || !testMode()) notFound();
  const v = await billingView(db, user, business.id, new Date());
  const what = v.unpaid ?? (v.waiting ? 'sign-up' : null);
  return (
    <div className="stack card" style={{ maxWidth: 500 }}>
      <h1>Pretend payment page</h1>
      <p style={{ margin: 0 }}>Nobody is charged. The real page, where you enter your card, comes later.</p>
      {v.unpaid ? <p style={{ margin: 0 }}>A bill of {v.invoices.find((i) => i.id === v.unpaid)?.total} that did not go through.</p> : v.plan && <p style={{ margin: 0 }}>{v.plan}</p>}
      <div className="row">
        {what ? <form action={pretendPay.bind(null, business.slug, what)}><button className="primary" type="submit">Pay</button></form> : <p className="muted" style={{ margin: 0 }}>There is nothing to pay.</p>}
        <Link className="btn" href={`/b/${business.slug}/billing`}>Go back</Link>
      </div>
    </div>
  );
}
