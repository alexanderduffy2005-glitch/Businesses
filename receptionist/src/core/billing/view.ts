/** What the billing screens show. */
import { asc, desc, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { businesses, invoices, type BillingPeriod, type Invoice, type Subscription } from '@/db/schema';
import { can, resolveBusinessId, type SessionUser } from '../access';
import { ForbiddenError } from '../errors';
import { TIMEZONE } from '../availability';
import { localDate } from '../time';
import { getCompany } from './company';
import { addMonths, dateRange, formatDate, lastDay } from './dates';
import { formatPence, planLine } from './money';
import { currentPeriod, latestSubscription } from './periods';
import { nextPrices } from './plans';
import { toMinutes, usedSeconds } from './usage';

/** In the order the founder sees them: what needs doing first. */
const ORDER = ['Payment failed', 'Waiting for card', 'Trial', 'Paid', 'No plan', 'Ended'] as const;
export type PayStatus = (typeof ORDER)[number];

const BILL: Record<Invoice['status'], string> = { open: 'Due', paid: 'Paid', failed: 'Payment failed', void: 'Cancelled' };
const billDate = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, day: 'numeric', month: 'short', year: 'numeric' }).format(d);

export type BillingView = {
  status: PayStatus; plan: string | null; trialDays: number;
  /** The month being counted, e.g. "1–31 January", and the minutes used in it. */
  month: string; used: number; included: number | null; resetsOn: string | null;
  /** A change on its way, in words. */
  next: string | null; endsOn: string | null;
  invoices: { id: string; date: string; total: string; status: string; extras: string | null; url: string | null }[];
};

const SUB_STATUS: Record<Subscription['status'], PayStatus> = { awaiting: 'Waiting for card', trial: 'Trial', active: 'Paid', ended: 'Ended' };

type State = { sub: Subscription | undefined; period: BillingPeriod | null; status: PayStatus; span: { startsOn: string; endsOn: string }; used: number };

/** Where a business stands. With no billing month under way, minutes are counted over the calendar month. */
async function stateOf(db: Db, businessId: string, now: Date): Promise<State> {
  const sub = await latestSubscription(db, businessId);
  const period = (await currentPeriod(db, businessId, now))?.period ?? null;
  const [failed] = await db.select({ id: invoices.id }).from(invoices).where(sql`${invoices.businessId} = ${businessId} and ${invoices.status} = 'failed'`).limit(1);
  const first = `${localDate(now).slice(0, 7)}-01`;
  const span = period ?? { startsOn: first, endsOn: addMonths(first, 1) };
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

export type BillingRow = {
  id: string; name: string; slug: string; phoneNumber: string | null; plan: string | null; used: number; included: number | null; status: PayStatus; paused: boolean; closed: boolean;
};

/** Every business, those needing attention first. */
export async function billingOverview(db: Db, now: Date): Promise<BillingRow[]> {
  const { vatRegistered: vat } = await getCompany(db);
  const rows: BillingRow[] = [];
  for (const b of await db.select().from(businesses).orderBy(asc(businesses.name))) {
    const { sub, period, status, used } = await stateOf(db, b.id, now);
    rows.push({
      id: b.id, name: b.name, slug: b.slug, phoneNumber: b.phoneNumber, plan: running(sub) ? planLine(sub, vat) : null,
      used, included: period?.includedMinutes ?? null, status, paused: !!b.phonePausedAt, closed: !!b.closedAt,
    });
  }
  return rows.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)); // sort keeps the names in order
}
