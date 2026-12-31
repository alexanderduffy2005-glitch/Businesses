/** What the billing screens show. */
import { and, asc, desc, eq, gt, gte, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { billingPeriods, businesses, calls, invoices, type BillingPeriod, type Business, type Invoice, type Subscription } from '@/db/schema';
import { can, resolveBusinessId, type SessionUser } from '../access';
import { ForbiddenError } from '../errors';
import { TIMEZONE } from '../availability';
import { localDate, localDateTime } from '../time';
import { getCompany } from './company';
import { addMonths, dateRange, formatDate, lastDay } from './dates';
import { formatPence, planLine } from './money';
import { currentPeriod, latestSubscription } from './periods';
import { nextPrices } from './plans';
import { toMinutes, usedSeconds, type Span } from './usage';

/** In the order the founder sees them: what needs doing first. */
const ORDER = ['Payment failed', 'Waiting for card', 'Trial', 'Paid', 'No plan', 'Ended'] as const;
export type PayStatus = (typeof ORDER)[number];

const BILL: Record<Invoice['status'], string> = { open: 'Due', paid: 'Paid', failed: 'Payment failed', void: 'Cancelled' };
const billDate = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, day: 'numeric', month: 'short', year: 'numeric' }).format(d);

export type BillingView = {
  status: PayStatus; plan: string | null; trialDays: number;
  /** A plan is set up but no card entered. The oldest bill that failed, if any: it can be paid even after the plan has ended. */
  waiting: boolean; unpaid: string | null;
  /** The month being counted, e.g. "1–31 January", and the minutes used in it. */
  month: string; used: number; included: number | null; resetsOn: string | null;
  /** A change on its way, in words. */
  next: string | null; endsOn: string | null;
  invoices: { id: string; date: string; total: string; status: string; extras: string | null; url: string | null }[];
};

const SUB_STATUS: Record<Subscription['status'], PayStatus> = { awaiting: 'Waiting for card', trial: 'Trial', active: 'Paid', ended: 'Ended' };

type State = { sub: Subscription | undefined; period: BillingPeriod | null; status: PayStatus; span: { startsOn: string; endsOn: string }; used: number };

function calendarMonth(now: Date): Span {
  const first = `${localDate(now).slice(0, 7)}-01`;
  return { startsOn: first, endsOn: addMonths(first, 1) };
}

/** Where a business stands. With no billing month under way, minutes are counted over the calendar month. */
async function stateOf(db: Db, businessId: string, now: Date): Promise<State> {
  const sub = await latestSubscription(db, businessId);
  const period = (await currentPeriod(db, businessId, now))?.period ?? null;
  const [failed] = await db.select({ id: invoices.id }).from(invoices).where(sql`${invoices.businessId} = ${businessId} and ${invoices.status} = 'failed'`).limit(1);
  const span = period ?? calendarMonth(now);
  return { sub, period, status: failed ? 'Payment failed' : sub ? SUB_STATUS[sub.status] : 'No plan', span, used: toMinutes(await usedSeconds(db, businessId, span)) };
}

const running = (s: Subscription | undefined): s is Subscription => !!s && s.status !== 'ended';

export async function billingView(db: Db, user: SessionUser, businessId: string, now: Date): Promise<BillingView> {
  resolveBusinessId(user, businessId);
  if (!can(user, 'viewBilling')) throw new ForbiddenError();
  const { vatRegistered: vat } = await getCompany(db);
  const { sub, period, status, span, used } = await stateOf(db, businessId, now);
  const bills = await db.select().from(invoices).where(eq(invoices.businessId, businessId)).orderBy(desc(invoices.issuedAt), desc(invoices.createdAt));
  const next = running(sub) && !sub.endsOn ? nextPrices(sub) : null;
  return {
    status, plan: running(sub) ? planLine(sub, vat) : null, trialDays: sub?.trialDays ?? 0,
    waiting: sub?.status === 'awaiting', unpaid: bills.findLast((b) => b.status === 'failed')?.id ?? null,
    month: dateRange(span.startsOn, span.endsOn), used, included: period?.includedMinutes ?? null,
    resetsOn: period && !sub?.endsOn ? formatDate(period.endsOn) : null,
    next: next && period ? `From ${formatDate(period.endsOn)}: ${planLine(next, vat)}` : null,
    endsOn: running(sub) && sub.endsOn ? lastDay(sub.endsOn) : null,
    invoices: bills.map((b) => ({
      id: b.id, date: billDate(b.issuedAt), total: formatPence(b.totalPence), status: BILL[b.status], url: b.url,
      extras: b.lines.filter((l) => l.key).map((l) => l.description.split(',')[0]).join(', ') || null,
    })),
  };
}

/** Whether anything is left to pay: a failed bill, or extra minutes not on a bill yet. */
export async function hasUnpaid(db: Db, businessId: string): Promise<boolean> {
  const [failed] = await db.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.businessId, businessId), eq(invoices.status, 'failed'))).limit(1);
  const [extras] = await db.select({ id: billingPeriods.id }).from(billingPeriods)
    .where(and(eq(billingPeriods.businessId, businessId), gt(billingPeriods.extrasPence, 0), isNull(billingPeriods.invoiceId))).limit(1);
  return !!failed || !!extras;
}

export type CallCost = { cents: number; perMinuteCents: number | null };

/** What each business's calls cost us, in US cents. For the founder only. */
export async function callCosts(db: Db, month: Span): Promise<Map<string, CallCost>> {
  const rows = await db.select({
    id: calls.businessId, micros: sql<string>`sum(${calls.costMicros})`, seconds: sql<string>`sum(${calls.durationSeconds})`,
  }).from(calls).where(and(isNotNull(calls.costMicros), gte(calls.startedAt, localDateTime(month.startsOn)), lt(calls.startedAt, localDateTime(month.endsOn))))
    .groupBy(calls.businessId);
  return new Map(rows.map((r) => {
    const cents = Number(r.micros) / 10_000, minutes = Number(r.seconds) / 60;
    return [r.id, { cents: Math.round(cents), perMinuteCents: minutes ? Math.round(cents / minutes) : null }];
  }));
}

export type BillingRow = {
  id: string; name: string; slug: string; stage: Business['stage']; phoneNumber: string | null; plan: string | null; used: number; included: number | null; status: PayStatus; paused: boolean; closed: boolean;
  /** This calendar month. Null when no call has cost anything. */
  cost: CallCost | null;
};

/** Every business, those needing attention first. */
export async function billingOverview(db: Db, now: Date): Promise<BillingRow[]> {
  const { vatRegistered: vat } = await getCompany(db);
  const rows: BillingRow[] = [];
  const costs = await callCosts(db, calendarMonth(now));
  for (const b of await db.select().from(businesses).orderBy(asc(businesses.name))) {
    const { sub, period, status, used } = await stateOf(db, b.id, now);
    rows.push({
      id: b.id, name: b.name, slug: b.slug, stage: b.stage, phoneNumber: b.phoneNumber, plan: running(sub) ? planLine(sub, vat) : null,
      used, included: period?.includedMinutes ?? null, status, paused: !!b.phonePausedAt, closed: !!b.closedAt, cost: costs.get(b.id) ?? null,
    });
  }
  return rows.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)); // sort keeps the names in order
}
