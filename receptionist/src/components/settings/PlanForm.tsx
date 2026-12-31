import { ActionButton } from '@/components/ActionButton';
import { ActionForm } from '@/components/ActionForm';
import type { Subscription } from '@/db/schema';
import { formatDate, lastDay } from '@/core/billing/dates';
import { planLine } from '@/core/billing/money';
import { nextPrices } from '@/core/billing/plans';
import { endPlanAction, pretendPaymentAction, savePlanAction, sendPaymentLinkAction } from '@/lib/settings-actions';

/** `from` is when the next billing month starts. `unpaid` is true when something is still owed, even on a plan that has ended. */
type Props = { businessId: string; sub: Subscription | null; from: string | null; vat: boolean; testMode: boolean; unpaid: boolean };

export function PlanForm({ businessId, sub, from, vat, testMode, unpaid }: Props) {
  const started = !!sub && sub.status !== 'awaiting';
  const shown = sub && (nextPrices(sub) ?? sub);
  const pounds = shown && (shown.monthlyPence / 100).toFixed(shown.monthlyPence % 100 ? 2 : 0);
  return (
    <div className="stack">
      {!sub && <p className="note">No plan yet, so this business is not charged.</p>}
      {started && <p className="muted" style={{ margin: 0 }}>Now: {planLine(sub, vat)}{sub.status === 'trial' ? ' (free trial)' : ''}</p>}
      {sub?.endsOn ? <p>This plan ends on {lastDay(sub.endsOn)}. You can set up a new one after that.</p> : (
        <ActionForm action={savePlanAction.bind(null, businessId)} submitLabel="Save plan">
          <div className="row">
            <label>Monthly fee (£)<input id="plan-monthly" name="monthly" inputMode="decimal" defaultValue={pounds ?? ''} required /></label>
            <label>Minutes included<input id="plan-minutes" name="minutes" inputMode="numeric" defaultValue={shown?.includedMinutes ?? ''} required /></label>
            <label>Extra minute (pence)<input id="plan-extra" name="extra" inputMode="numeric" defaultValue={shown?.extraPence ?? ''} required /></label>
            {!started && <label>Free trial (days)<input id="plan-trial" name="trialDays" type="number" min={0} max={90} defaultValue={sub?.trialDays ?? 0} /></label>}
          </div>
          {started && from && <p className="note">Changes start on {formatDate(from)}, and the owner is emailed.</p>}
          {vat && <p className="note">VAT is added to these prices.</p>}
        </ActionForm>
      )}
      {sub?.status === 'awaiting' && <ActionButton action={sendPaymentLinkAction.bind(null, businessId)}>Send payment link</ActionButton>}
      {sub && !sub.endsOn && (
        <ActionButton action={endPlanAction.bind(null, businessId)} className="danger"
          confirm={started ? 'End this plan? It runs to the end of the month already paid for, and any extra minutes are billed.' : 'End this plan? Nothing has been charged.'}>End plan</ActionButton>
      )}
      {testMode && (started || unpaid) && (
        <div className="stack">
          <p className="note">Payments are in test mode: nobody is charged.</p>
          <div className="row">
            <ActionButton action={pretendPaymentAction.bind(null, businessId, 'paid')}>Pretend: the next bill is paid</ActionButton>
            <ActionButton action={pretendPaymentAction.bind(null, businessId, 'failed')}>Pretend: the next bill fails</ActionButton>
          </div>
        </div>
      )}
    </div>
  );
}
