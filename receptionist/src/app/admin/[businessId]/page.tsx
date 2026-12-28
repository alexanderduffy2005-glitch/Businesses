import Link from 'next/link';
import { requireFounder, orNotFound } from '@/lib/session';
import { getSettings } from '@/core/settings';
import { getCompany } from '@/core/billing/company';
import { lastPeriod } from '@/core/billing/periods';
import { liveSubscription } from '@/core/billing/plans';
import { testMode } from '@/core/billing/test-payments';
import { ActionButton } from '@/components/ActionButton';
import { ActionForm } from '@/components/ActionForm';
import { ConfirmDelete } from '@/components/ConfirmDelete';
import { formatDate, lastDay } from '@/core/billing/dates';
import { billingEmail } from '@/core/billing/emails';
import { deletedOn, upcomingBookings } from '@/core/privacy/closing';
import { formatDateTime, localDate } from '@/core/time';
import { goLiveList } from '@/core/go-live';
import { closeBusinessAction, pausePhoneAction, reopenBusinessAction, saveGoLiveAction } from '@/lib/settings-actions';
import { setStageAction } from '@/lib/stage-actions';
import { hasUnpaid } from '@/core/billing/view';
import { PlanForm } from '@/components/settings/PlanForm';
import { SettingsForms } from '@/components/settings/SettingsForms';

export default async function AdminBusiness({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const { db } = await requireFounder();
  const s = await orNotFound(getSettings(db, businessId));
  const sub = await liveSubscription(db, businessId);
  const { closedAt } = s.business, live = s.business.stage === 'live';
  const list = goLiveList(s.business, sub), todo = list.filter((x) => !x.done).map((x) => x.label);
  const coming = await upcomingBookings(db, businessId, new Date());
  const email = await billingEmail(db, businessId);
  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>{s.business.name} <span className={live ? 'tag ai' : 'tag'}>{live ? 'Live' : 'Practice'}</span></h1>
        <Link className="btn" href={`/b/${s.business.slug}/calendar`}>Open dashboard</Link>
      </div>
      <nav className="row" aria-label="Sections">
        {['ready', 'details', 'plan', 'line', 'notifications', 'privacy', 'hours', 'services', 'staff', 'closures', 'faqs', 'users', 'close'].map((x) => <a key={x} href={`#${x}`}>{x[0].toUpperCase() + x.slice(1)}</a>)}
      </nav>
      <section className="card stack" id="ready" style={{ maxWidth: 900 }}>
        <h2>Ready to go live</h2>
        <ul className="checks">
          {list.map((x) => <li key={x.label}><span aria-hidden>{x.done ? '✓' : '○'}</span> {x.label}{x.note && <span className="muted"> · {x.note}</span>}<span className="sr">{x.done ? ' (done)' : ' (still to do)'}</span></li>)}
        </ul>
        <ActionForm action={saveGoLiveAction.bind(null, businessId)}>
          <label className="row" style={{ display: 'flex' }}><input id="live-health" name="handlesHealth" type="checkbox" style={{ width: 'auto' }} defaultChecked={s.business.handlesHealth} /> Callers may talk about their health</label>
          <div className="row">
            <label>Agreement signed on<input id="live-agreement" name="agreementSignedOn" type="date" defaultValue={s.business.agreementSignedOn ?? ''} /></label>
            <label>Privacy page linked on<input id="live-linked" name="privacyLinkedOn" type="date" defaultValue={s.business.privacyLinkedOn ?? ''} /></label>
            <label>Risk assessment done on<input id="live-dpia" name="dpiaDoneOn" type="date" defaultValue={s.business.dpiaDoneOn ?? ''} /></label>
            <label>Caller&apos;s number checked on<input id="live-caller-id" name="callerIdCheckedOn" type="date" defaultValue={s.business.callerIdCheckedOn ?? ''} /></label>
          </div>
        </ActionForm>
        <p style={{ margin: 0 }}>{live
          ? <><strong>This business is live.</strong> Anyone can ring it, and its clients get real messages.</>
          : <><strong>This business is practising.</strong> Only people on the <Link href="/admin/approved">approved list</Link> can ring it, and only they get its messages.</>}</p>
        {live
          ? <ActionButton action={setStageAction.bind(null, businessId, 'practice')} className="danger" confirm="Go back to practice? Everyone who is not on the approved list will be turned away.">Back to practice</ActionButton>
          : <ActionButton action={setStageAction.bind(null, businessId, 'live')} confirm={todo.length ? `Still to do:\n${todo.map((x) => `- ${x}`).join('\n')}\n\nGo live anyway?` : 'Go live? Anyone will be able to ring, and clients will get real messages.'}>Go live</ActionButton>}
      </section>
      <section className="card" id="plan" style={{ maxWidth: 900 }}>
        <h2>Plan</h2>
        <PlanForm businessId={businessId} sub={sub} from={sub ? (await lastPeriod(db, sub.id))?.endsOn ?? null : null} vat={(await getCompany(db)).vatRegistered} testMode={testMode()} unpaid={await hasUnpaid(db, businessId)} />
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
