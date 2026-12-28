import Link from 'next/link';
import { requireFounder, orNotFound } from '@/lib/session';
import { getSettings } from '@/core/settings';
import { getCompany } from '@/core/billing/company';
import { lastPeriod } from '@/core/billing/periods';
import { liveSubscription } from '@/core/billing/plans';
import { testMode } from '@/core/billing/test-payments';
import { ActionButton } from '@/components/ActionButton';
import { ConfirmDelete } from '@/components/ConfirmDelete';
import { formatDate, lastDay } from '@/core/billing/dates';
import { billingEmail } from '@/core/billing/emails';
import { deletedOn, upcomingBookings } from '@/core/privacy/closing';
import { formatDateTime, localDate } from '@/core/time';
import { closeBusinessAction, pausePhoneAction, reopenBusinessAction } from '@/lib/settings-actions';
import { PlanForm } from '@/components/settings/PlanForm';
import { SettingsForms } from '@/components/settings/SettingsForms';

export default async function AdminBusiness({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const { db } = await requireFounder();
  const s = await orNotFound(getSettings(db, businessId));
  const sub = await liveSubscription(db, businessId);
  const { closedAt } = s.business;
  const coming = await upcomingBookings(db, businessId, new Date());
  const email = await billingEmail(db, businessId);
  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>{s.business.name}</h1>
        <Link className="btn" href={`/b/${s.business.slug}/calendar`}>Open dashboard</Link>
      </div>
      <nav className="row" aria-label="Sections">
        {['details', 'plan', 'line', 'notifications', 'hours', 'services', 'staff', 'closures', 'faqs', 'users', 'close'].map((x) => <a key={x} href={`#${x}`}>{x[0].toUpperCase() + x.slice(1)}</a>)}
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
      <section className="card stack" id="close" style={{ maxWidth: 900 }}>
        <h2>{closedAt ? 'This business is closed' : 'Close this business'}</h2>
        {closedAt ? <>
          <p style={{ margin: 0 }}>Closed on {formatDate(localDate(closedAt))}. Its data can be downloaded until {lastDay(deletedOn(closedAt))}, and is then deleted.</p>
          <div className="row">
            <a className="btn" href={`/api/export/business/${businessId}`} download>Download its data</a>
            <ActionButton action={reopenBusinessAction.bind(null, businessId)}>Open it again</ActionButton>
          </div>
          <p className="note" style={{ margin: 0 }}>Its plan has ended. If you open it again, set up a new one.</p>
        </> : (
          <ConfirmDelete action={closeBusinessAction.bind(null, businessId)} expected={s.business.name} label={`Type ${s.business.name} to confirm`} button="Close business">
            The phone line and all messages stop, and the plan ends today. The owner has 30 days to download their data, then everything but the invoices is deleted.
            {coming > 0 && <strong> {coming === 1 ? '1 booking is' : `${coming} bookings are`} still to come. Those clients will not be told.</strong>}
            {!email && <strong> There is no email address for the owner, so please tell them yourself.</strong>}
          </ConfirmDelete>
        )}
      </section>
    </div>
  );
}
