import { notFound } from 'next/navigation';
import { can } from '@/core/access';
import { billingView } from '@/core/billing/view';
import { requireBusiness } from '@/lib/session';
import { openPaymentPage } from './actions';

export default async function BillingPage({ params }: { params: Promise<{ businessSlug: string }> }) {
  const { businessSlug } = await params;
  const { db, business, user } = await requireBusiness(businessSlug);
  if (!can(user, 'viewBilling')) notFound();
  const v = await billingView(db, user, business.id, new Date());
  const { waiting } = v;
  return (
    <div className="stack" style={{ maxWidth: 800 }}>
      <h1>Billing</h1>
      <section className="card stack" aria-label="Your plan">
        <h2>Your plan</h2>
        <p style={{ margin: 0 }}>{v.plan ?? (v.unpaid ? 'Your plan has ended, but there is a bill still to pay.' : 'You have no plan, so there is nothing to pay.')}</p>
        {waiting && v.trialDays > 0 && <p className="muted" style={{ margin: 0 }}>Starts with a free trial of {v.trialDays} days.</p>}
        {v.status === 'Trial' && <p className="muted" style={{ margin: 0 }}>You&apos;re on a free trial until {v.resetsOn ?? v.endsOn}. Nothing is charged for calls during it.</p>}
        {v.next && <p style={{ margin: 0 }}>{v.next}</p>}
        {v.endsOn && <p style={{ margin: 0 }}>Your plan ends on {v.endsOn}.</p>}
        {v.status === 'Payment failed' && <p className="error" style={{ margin: 0 }}>Your last payment didn&apos;t go through. Please check your card.</p>}
        {(v.plan || v.unpaid) && <form action={openPaymentPage.bind(null, business.slug)}><button className="primary" type="submit">{waiting ? 'Set up payment' : 'Manage card'}</button></form>}
      </section>
      <section className="card stack" aria-label="Minutes">
        <h2>Minutes, {v.month}</h2>
        {v.included === null ? <p style={{ margin: 0 }}>{v.used} minutes used</p> : (
          <>
            <progress className="meter" aria-label="Minutes used" max={Math.max(v.included, 1)} value={Math.min(v.used, v.included)} />
            <p style={{ margin: 0 }}>{v.used} of {v.included} minutes used{v.resetsOn ? ` · resets ${v.resetsOn}` : ''}</p>
            {v.used > v.included && <p className="muted" style={{ margin: 0 }}>{v.used - v.included} extra {v.status === 'Trial' ? 'minutes, free during your trial.' : 'minutes will be on your next bill.'}</p>}
          </>
        )}
      </section>
      <section className="card" aria-label="Invoices">
        <h2>Invoices</h2>
        {v.invoices.length === 0 ? <p className="muted">No invoices yet.</p> : (
          <table>
            <thead><tr><th>Date</th><th>Amount</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {v.invoices.map((i) => (
                <tr key={i.id}>
                  <td>{i.date}</td>
                  <td>{i.total}{i.extras && <span className="muted"> ({i.extras})</span>}</td>
                  <td className={i.status === 'Payment failed' ? 'error' : undefined}>{i.status}</td>
                  <td>{i.url && <a href={i.url}>View</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
