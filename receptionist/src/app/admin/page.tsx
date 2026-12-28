import Link from 'next/link';
import { requireFounder } from '@/lib/session';
import { billingOverview } from '@/core/billing/view';
import { displayPhone } from '@/core/phone';
import { ActionForm } from '@/components/ActionForm';
import { createBusinessAction } from '@/lib/settings-actions';

const dollars = (cents: number) => (cents / 100).toFixed(2);

export default async function AdminHome() {
  const { db } = await requireFounder();
  const list = await billingOverview(db, new Date());
  return (
    <div className="stack" style={{ maxWidth: 1100 }}>
      <h1>Businesses</h1>
      <div className="scroll"><table>
        <thead><tr><th>Name</th><th>Phone line</th><th>Plan</th><th>Minutes this month</th><th>Payment</th><th>Calls cost us</th><th></th></tr></thead>
        <tbody>
          {list.map((b) => (
            <tr key={b.id}>
              <td><Link href={`/admin/${b.id}`}>{b.name}</Link> <span className={b.stage === 'live' ? 'tag ai' : 'tag'}>{b.stage === 'live' ? 'Live' : 'Practice'}</span></td>
              <td>{b.phoneNumber ? displayPhone(b.phoneNumber) : <span className="muted">Not set up</span>}{b.closed ? ' · closed' : b.paused ? ' · paused' : ''}</td>
              <td>{b.plan ?? <span className="muted">None</span>}</td>
              <td>{b.included === null ? b.used : `${b.used} of ${b.included}`}</td>
              <td><span className={b.status === 'Payment failed' ? 'error' : undefined}>{b.status}</span></td>
              <td>{b.cost ? `$${dollars(b.cost.cents)}${b.cost.perMinuteCents === null ? '' : ` · $${dollars(b.cost.perMinuteCents)} a minute`}` : <span className="muted">None yet</span>}</td>
              <td><Link href={`/b/${b.slug}/calendar`}>Open dashboard</Link></td>
            </tr>
          ))}
          {list.length === 0 && <tr><td colSpan={7} className="muted">No businesses yet.</td></tr>}
        </tbody>
      </table></div>
      <section className="card">
        <h2>New business</h2>
        <ActionForm action={createBusinessAction} submitLabel="Create business">
          <label>Business name<input id="new-business-name" name="name" required /></label>
        </ActionForm>
      </section>
    </div>
  );
}
