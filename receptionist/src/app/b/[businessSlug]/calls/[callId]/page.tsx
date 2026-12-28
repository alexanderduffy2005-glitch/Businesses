import { notFound } from 'next/navigation';
import { can } from '@/core/access';
import Link from 'next/link';
import { requireBusiness, orNotFound } from '@/lib/session';
import { getCall, outcomeLabel } from '@/core/calls';
import { logAccess } from '@/core/privacy/access-log';
import { formatDateTime } from '@/core/time';
import { Transcript, duration, ukPhone } from '@/components/calls/CallDetail';
import { JobSheet } from '@/components/calls/JobSheet';

export default async function CallPage({ params }: { params: Promise<{ businessSlug: string; callId: string }> }) {
  const { businessSlug, callId } = await params;
  const { db, business, user } = await requireBusiness(businessSlug);
  if (!can(user, 'viewCalls')) notFound();
  const c = await orNotFound(getCall(db, business.id, callId));
  await logAccess(db, user, business.id, 'call.opened', c.id, new Date());
  const base = `/b/${business.slug}`;
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <Link href={`${base}/calls`}>← Calls</Link>
      <h1>{c.clientName ?? ukPhone(c.fromNumber)}</h1>
      <p className="muted" style={{ margin: 0 }}>{formatDateTime(c.startedAt)} · {duration(c.durationSeconds)} · <span className="tag">{outcomeLabel(c.outcome)}</span>{c.direction === 'outbound' && <> <span className="tag">Call-back</span></>}</p>
      <div className="row">
        {c.clientId && <Link className="btn" href={`${base}/clients/${c.clientId}`}>Client record</Link>}
        {c.bookingId && <Link className="btn" href={`${base}/calendar/booking/${c.bookingId}`}>Open booking</Link>}
      </div>
      <section className="card stack">
        <h2>Summary</h2>
        {c.jobSheet || c.summaryStatus !== 'none'
          ? <JobSheet sheet={c.jobSheet} status={c.summaryStatus} />
          : <p style={{ margin: 0 }}>{c.summary ?? 'No summary for this call.'}</p>}
        <Transcript lines={c.transcript} />
        {c.recordingPath && <audio controls preload="none" src={`/api/recordings/${c.id}`} style={{ width: '100%' }} />}
      </section>
    </div>
  );
}
