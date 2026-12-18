import Link from 'next/link';
import { requireFounder, orNotFound } from '@/lib/session';
import { getSettings } from '@/core/settings';
import { SettingsForms } from '@/components/settings/SettingsForms';

export default async function AdminBusiness({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const { db } = await requireFounder();
  const s = await orNotFound(getSettings(db, businessId));
  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>{s.business.name}</h1>
        <Link className="btn" href={`/b/${s.business.slug}/calendar`}>Open dashboard</Link>
      </div>
      <nav className="row" aria-label="Sections">
        {['details', 'notifications', 'hours', 'services', 'staff', 'closures', 'faqs', 'users'].map((x) => <a key={x} href={`#${x}`}>{x[0].toUpperCase() + x.slice(1)}</a>)}
      </nav>
      <SettingsForms s={s} founder />
    </div>
  );
}
