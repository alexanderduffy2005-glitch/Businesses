import { notFound } from 'next/navigation';
import { can } from '@/core/access';
import Link from 'next/link';
import { requireBusiness } from '@/lib/session';
import { listCalls, OUTCOME_LABELS, type CallOutcome, outcomeLabel } from '@/core/calls';
import { formatDateTime } from '@/core/time';
import { duration, ukPhone } from '@/components/calls/CallDetail';

type Props = { params: Promise<{ businessSlug: string }>; searchParams: Promise<{ outcome?: string; page?: string }> };

export default async function CallsPage({ params, searchParams }: Props) {
  const { businessSlug } = await params;
  const sp = await searchParams;
  const { db, business, user } = await requireBusiness(businessSlug);
  if (!can(user, 'viewCalls')) notFound();
  const outcome = (sp.outcome && sp.outcome in OUTCOME_LABELS ? sp.outcome : undefined) as CallOutcome | undefined;
  const r = await listCalls(db, business.id, { outcome, page: Number(sp.page) || 1 });
  const base = `/b/${business.slug}/calls`;
  const q = (o?: string, p?: number) => `${base}?${new URLSearchParams({ ...(o ? { outcome: o } : {}), ...(p && p > 1 ? { page: String(p) } : {}) })}`;
  return (
    <div className="stack" style={{ maxWidth: 1000 }}>
      <h1>Calls</h1>
      <nav className="row" aria-label="Filter by outcome">
        <Link className={`btn${!outcome ? ' primary' : ''}`} href={q()}>All</Link>
        {Object.entries(OUTCOME_LABELS).map(([k, label]) => <Link key={k} className={`btn${outcome === k ? ' primary' : ''}`} href={q(k)}>{label}</Link>)}
      </nav>
      <div className="scroll">
        <table>
          <thead><tr><th>When</th><th>Caller</th><th>Outcome</th><th>Length</th></tr></thead>
          <tbody>
            {r.rows.map((c) => (
              <tr key={c.id}>
                <td><Link href={`${base}/${c.id}`}>{formatDateTime(c.startedAt)}</Link></td>
                <td>{c.clientName ?? ukPhone(c.fromNumber)}</td>
                <td><span className="tag">{outcomeLabel(c.outcome)}</span>{c.direction === 'outbound' && <> <span className="tag">Call-back</span></>}</td>
                <td>{duration(c.durationSeconds)}</td>
              </tr>
            ))}
            {r.rows.length === 0 && <tr><td colSpan={4} className="muted">No calls yet. They&apos;ll appear here once the phone line is connected.</td></tr>}
          </tbody>
        </table>
      </div>
      {r.pages > 1 && (
        <div className="row">
          {r.page > 1 && <Link className="btn" href={q(outcome, r.page - 1)}>‹ Newer</Link>}
          <span className="muted">Page {r.page} of {r.pages}</span>
          {r.page < r.pages && <Link className="btn" href={q(outcome, r.page + 1)}>Older ›</Link>}
        </div>
      )}
    </div>
  );
}
