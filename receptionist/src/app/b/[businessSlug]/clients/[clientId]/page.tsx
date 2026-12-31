import Link from 'next/link';
import { requireBusiness, orNotFound } from '@/lib/session';
import { getClientDetail } from '@/core/clients';
import { outcomeLabel } from '@/core/calls';
import { can } from '@/core/access';
import { logAccess } from '@/core/privacy/access-log';
import { ActionForm } from '@/components/ActionForm';
import { ConfirmDelete } from '@/components/ConfirmDelete';
import { deleteClientAction } from '@/lib/privacy-actions';
import { saveClientEmailAction } from '../../calendar/actions';
import { formatDateTime } from '@/core/time';
import { Transcript, ukPhone } from '@/components/calls/CallDetail';

export default async function ClientPage({ params }: { params: Promise<{ businessSlug: string; clientId: string }> }) {
  const { businessSlug, clientId } = await params;
  const { db, business, user } = await requireBusiness(businessSlug);
  const showCalls = can(user, 'viewCalls');
  const d = await orNotFound(getClientDetail(db, business.id, clientId));
  const base = `/b/${business.slug}`;
  const now = new Date();
  await logAccess(db, user, business.id, 'client.opened', d.client.id, now);
  return (
    <div className="stack" style={{ maxWidth: 820 }}>
      <Link href={`${base}/clients`}>← Clients</Link>
      <h1>{d.client.name}</h1>
      <p className="muted" style={{ margin: 0 }}>
        <a href={`tel:${d.client.phone}`}>{ukPhone(d.client.phone)}</a>
        {d.client.email && <> · <a href={`mailto:${d.client.email}`}>{d.client.email}</a></>}
        {d.client.address && <><br />{d.client.address}</>}
      </p>
      <details>
        <summary>{d.client.email ? 'Change email address' : 'Add an email address'}</summary>
        <ActionForm action={saveClientEmailAction.bind(null, business.slug, d.client.id)}>
          <label>Email<input id="client-email" name="email" type="email" defaultValue={d.client.email ?? ''} /></label>
        </ActionForm>
      </details>
      <section className="card">
        <h2>Bookings</h2>
        <table>
          <thead><tr><th>When</th><th>Service</th><th>With</th><th>Status</th></tr></thead>
          <tbody>
            {d.bookings.map((b) => (
              <tr key={b.id}>
                <td>{b.status === 'booked' ? <Link href={`${base}/calendar/booking/${b.id}`}>{formatDateTime(b.startsAt)}</Link> : formatDateTime(b.startsAt)}</td>
                <td>{b.serviceName}</td><td>{b.staffName}</td>
                <td>{b.status === 'cancelled' ? 'Cancelled' : b.startsAt > now ? 'Upcoming' : 'Visited'}</td>
              </tr>
            ))}
            {d.bookings.length === 0 && <tr><td colSpan={4} className="muted">No bookings yet.</td></tr>}
          </tbody>
        </table>
      </section>
      {showCalls && <section className="card stack">
        <h2>Calls</h2>
        {d.calls.length === 0 && <p className="muted" style={{ margin: 0 }}>No calls yet.</p>}
        {d.calls.map((c) => (
          <article key={c.id} className="stack" style={{ gap: 6, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
            <p style={{ margin: 0 }}><Link href={`${base}/calls/${c.id}`}>{formatDateTime(c.startedAt)}</Link> · <span className="tag">{outcomeLabel(c.outcome)}</span></p>
            {c.summary && <p style={{ margin: 0 }}>{c.summary}</p>}
            <Transcript lines={c.transcript} />
          </article>
        ))}
      </section>}
      {can(user, 'managePersonalData') && <section className="card stack">
        <h2>Their data</h2>
        <p style={{ margin: 0 }}><a className="btn" href={`/api/export/client/${d.client.id}`} download>Download their data</a></p>
        <p className="note" style={{ margin: 0 }}>Everything held about them in one file, for when they ask for a copy. Read it before you send it on.</p>
        <ConfirmDelete action={deleteClientAction.bind(null, business.slug, d.client.id)} expected={d.client.name} label={`Type ${d.client.name} to confirm`} button="Delete this client">
          This removes their details, recordings, transcripts and messages for good. Past bookings stay in the calendar as &ldquo;Deleted client&rdquo;. It can&apos;t be undone.
        </ConfirmDelete>
      </section>}
    </div>
  );
}
