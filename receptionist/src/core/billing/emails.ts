/** Emails about the plan and payments. Links go to our own Billing page: the payments service's links stop working after a while. */
import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { businesses, invoices, subscriptions, users } from '@/db/schema';
import type { EmailPart } from '../notify/format';
import type { BillingKind } from '../notify/types';
import { GONE, Skip, type Ctx, type Words } from '../notify/words';
import { deletedOn } from '../privacy/dates';
import { localDate } from '../time';
import { getCompany } from './company';
import { formatDate, lastDay } from './dates';
import { formatPence, perMinute, planLine } from './money';
import { currentPeriod } from './periods';
import { toMinutes, usedSeconds } from './usage';

type Prices = { monthlyPence: number; includedMinutes: number; extraPence: number };

/** Where the owner's bills go: their notification address, or else the first owner's login. */
export async function billingEmail(db: Db, businessId: string): Promise<string | null> {
  const [b] = await db.select({ email: businesses.notifyEmail }).from(businesses).where(eq(businesses.id, businessId));
  if (b?.email) return b.email;
  const [u] = await db.select({ email: users.email }).from(users).where(and(eq(users.businessId, businessId), eq(users.role, 'owner'))).orderBy(asc(users.createdAt)).limit(1);
  return u?.email ?? null;
}

export const billingRecipient = async (c: Ctx): Promise<string | null> =>
  c.m.audience === 'founder' ? (c.m.data as { to: string }).to : billingEmail(c.db, c.business.id);

const link = (c: Ctx, label = 'Open your billing page'): EmailPart => ({ link: { label, url: `${c.baseUrl}/b/${c.business.slug}/billing` } });
const same = (a: Prices, b: Prices) => a.monthlyPence === b.monthlyPence && a.includedMinutes === b.includedMinutes && a.extraPence === b.extraPence;

async function subscription(c: Ctx) {
  const id = (c.m.data as { subscriptionId?: string }).subscriptionId;
  const [s] = await c.db.select().from(subscriptions).where(and(eq(subscriptions.businessId, c.business.id), id ? eq(subscriptions.id, id) : eq(subscriptions.status, 'awaiting')));
  return s;
}

async function paymentLink(c: Ctx): Promise<Words> {
  const s = await subscription(c);
  if (!s) throw new Skip('Payment is already set up');
  const { vatRegistered } = await getCompany(c.db);
  return {
    head: 'Set up payment for your AI receptionist',
    parts: [
      { text: `Your plan for ${c.business.name}:\n${planLine(s, vatRegistered)}` },
      { text: s.trialDays ? `It starts with a free trial of ${s.trialDays} days. You enter your card now, and the first payment is taken when the trial ends.` : 'You pay each month in advance. Extra minutes go on the next bill.' },
      link(c, 'Set up payment'),
    ],
  };
}

async function priceChange(c: Ctx): Promise<Words> {
  const d = c.m.data as Prices & { from: string; undo?: boolean };
  const s = await subscription(c);
  if (!s || s.status === 'ended') throw new Skip(GONE);
  const { vatRegistered: vat } = await getCompany(c.db);
  const waiting = s.nextMonthlyPence !== null;
  const planned: Prices = waiting ? { monthlyPence: s.nextMonthlyPence!, includedMinutes: s.nextIncludedMinutes!, extraPence: s.nextExtraPence! } : s;
  if (s.endsOn || !same(d, planned) || (d.undo && waiting)) throw new Skip('The price has changed since');
  if (d.undo) return { head: "Your plan isn't changing after all", parts: [{ text: `It stays as it is now:\n${planLine(s, vat)}` }, link(c)] };
  return {
    head: `Your plan changes on ${formatDate(d.from)}`,
    parts: [{ heading: `From ${formatDate(d.from)}`, text: planLine(d, vat) }, ...(waiting ? [{ heading: 'Until then', text: planLine(s, vat) }] : []), link(c)],
  };
}

async function minutes(c: Ctx): Promise<Words> {
  const { periodId } = c.m.data as { periodId: string };
  const now = await currentPeriod(c.db, c.business.id, c.now);
  if (now?.period.id !== periodId || now.period.endsOn <= localDate(c.now)) throw new Skip('That month is over');
  const p = now.period;
  const { vatRegistered } = await getCompany(c.db);
  const price = `${perMinute(p.extraPence)}${vatRegistered ? ' + VAT' : ''}`;
  const all = c.m.kind === 'owner.minutes-100';
  const used = toMinutes(await usedSeconds(c.db, c.business.id, p));
  return {
    head: all ? `You've used all ${p.includedMinutes} of your minutes` : `You've used ${used} of your ${p.includedMinutes} minutes`,
    parts: [
      { text: all ? `Your calls are still answered. Each extra minute costs ${price}, on your next bill.`
        : `If you go over, your calls are still answered. Each extra minute costs ${price}, on your next bill.` },
      { text: `Your minutes start again on ${formatDate(p.endsOn)}.` },
      link(c),
    ],
  };
}

async function paymentFailed(c: Ctx): Promise<Words> {
  const [bill] = await c.db.select().from(invoices).where(and(eq(invoices.id, (c.m.data as { invoiceId: string }).invoiceId), eq(invoices.businessId, c.business.id)));
  if (!bill) throw new Skip(GONE);
  if (bill.status !== 'failed') throw new Skip(bill.status === 'paid' ? 'It has been paid' : 'It is no longer due');
  const amount = formatPence(bill.totalPence);
  if (c.m.audience === 'founder') {
    const owner = await billingEmail(c.db, c.business.id);
    return {
      head: `Payment failed: ${c.business.name}, ${amount}`,
      parts: [
        { text: `It first failed on ${formatDate(localDate(bill.firstFailedAt!))}.` },
        { text: owner ? 'The owner has been emailed a link to pay.' : 'There is no email address for the owner, so please ring them.' },
        { text: 'Their phone line keeps working unless you pause it.' },
        { link: { label: 'Open the business', url: `${c.baseUrl}/admin/${c.business.id}` } },
      ],
    };
  }
  const answering = !c.business.phonePausedAt && !c.business.closedAt;
  return {
    head: `Your payment of ${amount} didn't go through`,
    parts: [{ text: `Please check your card on your billing page.${answering ? ' Your phone line is still working, and your calls are still answered.' : ''}` }, link(c)],
  };
}

async function closing(c: Ctx): Promise<Words> {
  const { closedAt } = c.m.data as { closedAt: string };
  if (c.business.closedAt?.toISOString() !== closedAt) throw new Skip('The account is open again');
  return {
    head: `Your account for ${c.business.name} is closed`,
    parts: [
      { text: 'Your phone line has stopped, and your clients no longer get messages from us, including reminders.' },
      { text: `You can download your clients, calendar, calls and recordings until ${lastDay(deletedOn(c.business.closedAt))}. After that they are deleted for good. We keep only our invoices to you, for tax.` },
      link(c, 'Download your data'),
    ],
  };
}

const WRITERS: Partial<Record<BillingKind, (c: Ctx) => Promise<Words>>> = {
  'owner.payment-link': paymentLink, 'owner.price-change': priceChange, 'owner.minutes-80': minutes, 'owner.minutes-100': minutes,
  'owner.closing': closing, 'owner.payment-failed': paymentFailed, 'founder.payment-failed': paymentFailed,
};

export const isBilling = (kind: string): boolean => kind in WRITERS;
export const billingWords = (c: Ctx): Promise<Words> => WRITERS[c.m.kind as BillingKind]!(c);
