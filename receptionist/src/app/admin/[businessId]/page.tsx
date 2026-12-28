import Link from 'next/link';
import { requireFounder, orNotFound } from '@/lib/session';
import { getSettings } from '@/core/settings';
import { getCompany } from '@/core/billing/company';
import { lastPeriod } from '@/core/billing/periods';
import { liveSubscription } from '@/core/billing/plans';
import { testMode } from '@/core/billing/test-payments';
import { PlanForm } from '@/components/settings/PlanForm';
import { SettingsForms } from '@/components/settings/SettingsForms';

export default async function AdminBusiness({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const { db } = await requireFounder();
  const s = await orNotFound(getSettings(db, businessId));
  const sub = await liveSubscription(db, businessId);
  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>{s.business.name}</h1>
        <Link className="btn" href={`/b/${s.business.slug}/calendar`}>Open dashboard</Link>
      </div>
      <nav className="row" aria-label="Sections">
        {['details', 'plan', 'notifications', 'hours', 'services', 'staff', 'closures', 'faqs', 'users'].map((x) => <a key={x} href={`#${x}`}>{x[0].toUpperCase() + x.slice(1)}</a>)}
      </nav>
      <section className="card" id="plan" style={{ maxWidth: 900 }}>
        <h2>Plan</h2>
        <PlanForm businessId={businessId} sub={sub} from={sub ? (await lastPeriod(db, sub.id))?.endsOn ?? null : null} vat={(await getCompany(db)).vatRegistered} testMode={testMode()} />
      </section>
      <SettingsForms s={s} founder />
    </div>
  );
}
