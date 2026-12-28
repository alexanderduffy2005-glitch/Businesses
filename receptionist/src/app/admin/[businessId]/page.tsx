import Link from 'next/link';
import { requireFounder, orNotFound } from '@/lib/session';
import { getSettings } from '@/core/settings';
import { getCompany } from '@/core/billing/company';
import { lastPeriod } from '@/core/billing/periods';
import { liveSubscription } from '@/core/billing/plans';
import { testMode } from '@/core/billing/test-payments';
import { ActionButton } from '@/components/ActionButton';
import { formatDateTime } from '@/core/time';
import { pausePhoneAction } from '@/lib/settings-actions';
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
        {['details', 'plan', 'line', 'notifications', 'hours', 'services', 'staff', 'closures', 'faqs', 'users'].map((x) => <a key={x} href={`#${x}`}>{x[0].toUpperCase() + x.slice(1)}</a>)}
      </nav>
      <section className="card" id="plan" style={{ maxWidth: 900 }}>
        <h2>Plan</h2>
        <PlanForm businessId={businessId} sub={sub} from={sub ? (await lastPeriod(db, sub.id))?.endsOn ?? null : null} vat={(await getCompany(db)).vatRegistered} testMode={testMode()} />
      </section>
      <section className="card stack" id="line" style={{ maxWidth: 900 }}>
        <h2>Phone line</h2>
        <p style={{ margin: 0 }}>{s.business.phonePausedAt ? <strong>Paused since {formatDateTime(s.business.phonePausedAt)}</strong> : 'On'}</p>
        {s.business.phonePausedAt
          ? <ActionButton action={pausePhoneAction.bind(null, businessId, false)}>Restart phone line</ActionButton>
          : <ActionButton action={pausePhoneAction.bind(null, businessId, true)} className="danger">Pause phone line</ActionButton>}
        <p className="note">While it is paused, callers will hear that you can&apos;t take their call. This doesn&apos;t pause the subscription.</p>
      </section>
      <SettingsForms s={s} founder />
    </div>
  );
}
