// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Subscription } from '@/db/schema';
import { parsePlanForm } from '@/lib/settings-forms';
import { PlanForm } from './PlanForm';

vi.mock('@/lib/settings-actions', () => Object.fromEntries(['savePlanAction', 'sendPaymentLinkAction', 'endPlanAction', 'pretendPaymentAction'].map((k) => [k, vi.fn(async () => null)])));

const sub = (patch: Partial<Subscription> = {}) => ({
  id: 's', status: 'active', monthlyPence: 9950, includedMinutes: 300, extraPence: 25, trialDays: 0, nextMonthlyPence: null, nextIncludedMinutes: null, nextExtraPence: null, endsOn: null, ...patch,
}) as Subscription;
const show = (s: Subscription | null, testMode = true, unpaid = false) => render(<PlanForm businessId="b" sub={s} from="2027-02-01" vat={false} testMode={testMode} unpaid={unpaid} />);

describe('PlanForm', () => {
  it('starts empty: there are no default prices', () => {
    show(null);
    for (const label of ['Monthly fee (£)', 'Minutes included', 'Extra minute (pence)']) expect(screen.getByLabelText(label)).toHaveValue('');
    expect(screen.queryByText('Send payment link')).toBeNull();
    expect(screen.queryByText('End plan')).toBeNull();
  });

  it('shows the figures in pounds and pence, and says when a change will start', () => {
    show(sub({ nextMonthlyPence: 12000, nextIncludedMinutes: 400, nextExtraPence: 30 }));
    expect(screen.getByLabelText('Monthly fee (£)')).toHaveValue('120');
    expect(screen.getByText(/Now: £99.50 a month/)).toBeInTheDocument();
    expect(screen.getByText(/Changes start on 1 February/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Free trial (days)')).toBeNull();
    expect(screen.getByText('Pretend: the next bill fails')).toBeInTheDocument();
  });

  it('can still pretend the last bill was paid after the plan has ended', () => {
    show(null, true, true);
    expect(screen.getByText('Pretend: the next bill is paid')).toBeInTheDocument();
  });

  it('offers the payment link while waiting for a card, and no pretending with real payments', () => {
    show(sub({ status: 'awaiting' }), false);
    expect(screen.getByText('Send payment link')).toBeInTheDocument();
    expect(screen.queryByText(/Pretend/)).toBeNull();
  });
});

describe('parsePlanForm', () => {
  const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  it('reads what is typed and says which box is wrong', () => {
    expect(parsePlanForm(form({ monthly: '£99', minutes: '1,000', extra: '25p', trialDays: '14' }))).toEqual({ monthlyPence: 9900, includedMinutes: 1000, extraPence: 25, trialDays: 14 });
    expect(parsePlanForm(form({ monthly: '99.50', minutes: '300', extra: '0' })).trialDays).toBe(0);
    expect(() => parsePlanForm(form({ monthly: 'ninety', minutes: '300', extra: '25' }))).toThrow('Enter the monthly fee in pounds, like 99 or 99.50');
    expect(() => parsePlanForm(form({ monthly: '99', minutes: '', extra: '25' }))).toThrow('Enter the minutes included, like 300');
    expect(() => parsePlanForm(form({ monthly: '99', minutes: '300', extra: '0.25' }))).toThrow('Enter the price of an extra minute in pence, like 25');
  });
});
