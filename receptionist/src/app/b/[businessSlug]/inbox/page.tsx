import Link from 'next/link';
import { requireBusiness } from '@/lib/session';
import { listInbox } from '@/core/inbox';
import { formatDateTime } from '@/core/time';
import { ukPhone } from '@/components/calls/CallDetail';
import { setInboxDoneAction } from './actions';

const KIND = { message: 'Message', lead: 'Lead', callback: 'Callback request' } as const;

export default async function InboxPage({ params, searchParams }: { params: Promise<{ businessSlug: string }>; searchParams: Promise<{ done?: string }> }) {
  const { businessSlug } = await params;
  const showDone = (await searchParams).done === '1';
  const { db, business } = await requireBusiness(businessSlug);
  const items = await listInbox(db, business.id, { includeDone: showDone });
  const base = `/b/${business.slug}`;
  return (
    <div className="stack" style={{ maxWidth: 820 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Inbox</h1>
        <Link className="btn" href={`${base}/inbox${showDone ? '' : '?done=1'}`}>{showDone ? 'Hide done' : 'Show done'}</Link>
      </div>
      {items.length === 0 && <p className="card muted">Nothing waiting. Messages, leads and callback requests from calls land here.</p>}
      {items.map((i) => (
        <article key={i.id} className="card stack" style={{ gap: 8, opacity: i.doneAt ? 0.6 : 1 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span><span className="tag">{KIND[i.kind]}</span> <span className="muted">{formatDateTime(i.createdAt)}</span></span>
            <form action={setInboxDoneAction.bind(null, business.slug, i.id, !i.doneAt)}>
              <button type="submit" className={i.doneAt ? '' : 'primary'}>{i.doneAt ? 'Reopen' : 'Done'}</button>
            </form>
          </div>
          <p style={{ margin: 0, whiteSpace: 'pre-line' }}>{i.body}</p>
          {Object.keys(i.data).length > 0 && (
            <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '2px 12px' }}>
              {Object.entries(i.data).flatMap(([k, v]) => [<dt key={`k-${k}`} className="muted">{k}</dt>, <dd key={`v-${k}`} style={{ margin: 0 }}>{v}</dd>])}
            </dl>
          )}
          <div className="row note">
            {i.clientId && <Link href={`${base}/clients/${i.clientId}`}>{i.clientName}</Link>}
            {i.clientPhone && <a href={`tel:${i.clientPhone}`}>{ukPhone(i.clientPhone)}</a>}
            {i.callId && <Link href={`${base}/calls/${i.callId}`}>View call</Link>}
          </div>
        </article>
      ))}
    </div>
  );
}
