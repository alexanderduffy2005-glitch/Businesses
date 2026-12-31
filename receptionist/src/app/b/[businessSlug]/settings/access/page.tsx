import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can } from '@/core/access';
import { listAccess } from '@/core/privacy/access-log';
import { formatDateTime } from '@/core/time';
import { requireBusiness } from '@/lib/session';

type Props = { params: Promise<{ businessSlug: string }>; searchParams: Promise<{ page?: string }> };

export default async function AccessPage({ params, searchParams }: Props) {
  const { businessSlug } = await params;
  const { db, business, user } = await requireBusiness(businessSlug);
  if (!can(user, 'managePersonalData')) notFound();
  const page = Math.max(1, Math.floor(Number((await searchParams).page)) || 1);
  const r = await listAccess(db, user, business.id, page);
  const base = `/b/${business.slug}/settings`;
  return (
    <div className="stack" style={{ maxWidth: 820 }}>
      <Link href={base}>← Settings</Link>
      <h1>Who has opened call details</h1>
      <p className="muted" style={{ margin: 0 }}>Every time someone opens a call or a client, plays a recording, or downloads or deletes a client&apos;s details. Kept for 12 months.</p>
      <div className="scroll">
        <table>
          <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
          <tbody>
            {r.rows.map((e, i) => <tr key={i}><td>{formatDateTime(e.at)}</td><td>{e.who}</td><td>{e.what}</td></tr>)}
            {r.rows.length === 0 && <tr><td colSpan={3} className="muted">Nothing on this page.</td></tr>}
          </tbody>
        </table>
      </div>
      {r.pages > 1 && (
        <div className="row">
          {page > 1 && <Link className="btn" href={`${base}/access?page=${page - 1}`}>‹ Newer</Link>}
          <span className="muted">Page {page} of {r.pages}</span>
          {page < r.pages && <Link className="btn" href={`${base}/access?page=${page + 1}`}>Older ›</Link>}
        </div>
      )}
    </div>
  );
}
