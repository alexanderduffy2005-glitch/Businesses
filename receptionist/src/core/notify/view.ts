/** What the screens show about messages. */
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@/db/client';
import { bookings, businesses, callbacks, messages, staff, type Callback, type Message } from '@/db/schema';
import { can, resolveBusinessId, type SessionUser } from '../access';
import { displayPhone, isUkMobile } from '../phone';
import { PRACTICE_REASON } from '../stage';
import type { MessageKind } from './types';

export type MessageView = { id: string; label: string; status: string; at: Date; reason: string | null; text: string | null };

const KINDS: Record<MessageKind, string> = {
  'client.booked': 'Confirmation', 'client.moved': 'Change of time', 'client.cancelled': 'Cancellation', 'client.reminder': 'Reminder',
  'owner.call': 'Job sheet', 'owner.weekly': 'Weekly report',
  'staff.sheet': 'Job sheet', 'staff.booked': 'New booking', 'staff.moved': 'Change of time', 'staff.cancelled': 'Cancellation', 'staff.gone': 'No longer theirs',
  'owner.payment-link': 'Payment link', 'owner.price-change': 'Price change', 'owner.minutes-80': '80% of minutes used', 'owner.minutes-100': 'All minutes used',
  'owner.payment-failed': 'Payment failed', 'founder.payment-failed': 'Payment failed', 'owner.closing': 'Account closing',
};
export const STATUSES: Record<Message['status'], string> = {
  queued: 'Waiting', sending: 'Waiting', sent: 'Sent', failed: 'Not delivered', skipped: 'Not sent', unsure: 'May not have arrived',
};

export const messageLabel = (m: Pick<Message, 'kind' | 'channel' | 'audience' | 'to'>, staffName?: string | null) => {
  const how = m.channel === 'sms' ? 'text' : 'email';
  // Owners' and staff members' own numbers are not for everyone who can open the booking.
  const to = m.audience === 'owner' ? 'the owner' : m.audience === 'founder' ? 'the founder' : m.audience === 'staff' ? staffName ?? 'a staff member' : m.to && displayPhone(m.to);
  return `${KINDS[m.kind as MessageKind] ?? m.kind} · ${how}${to ? ` to ${to}` : ''}`;
};

export async function bookingMessages(db: Db, user: SessionUser, businessId: string, bookingId: string): Promise<MessageView[]> {
  resolveBusinessId(user, businessId);
  const rows = await db.select({ m: messages, staffName: staff.name }).from(messages)
    .innerJoin(bookings, and(eq(bookings.id, messages.bookingId), eq(bookings.businessId, businessId)))
    .leftJoin(staff, and(eq(staff.id, messages.staffId), eq(staff.businessId, businessId)))
    .where(and(eq(messages.businessId, businessId), eq(messages.bookingId, bookingId))).orderBy(asc(messages.createdAt), asc(messages.channel));
  const seesAll = can(user, 'viewCalls');
  return rows.map(({ m, staffName }) => ({
    id: m.id, label: messageLabel(m, staffName), status: STATUSES[m.status], at: m.sentAt ?? m.dueAt,
    reason: (m.status === 'skipped' || m.status === 'failed') && (seesAll || m.error !== PRACTICE_REASON) ? m.error : null,
    text: seesAll || m.audience === 'client' ? m.text : null,
  }));
}

/** What cancelling will do for the client, given how they can be reached. */
export function clientNotice(c: { name: string; phone: string; email: string | null }, started = false): string {
  if (started) return `This booking has already started, so ${c.name} will not be told.`;
  const ways = [...(isUkMobile(c.phone) ? ['text'] : []), ...(z.string().email().safeParse(c.email?.trim()).success ? ['email'] : [])];
  return ways.length ? `${c.name} will be told by ${ways.join(' and ')}.` : `${c.name} can't be texted or emailed, so please ring them.`;
}

const NEWEST = 100;
/** The newest messages and call-backs, real or pretend, for the founder. */
export async function newestMessages(db: Db, q: { businessId?: string }): Promise<{
  messages: (Message & { businessName: string })[]; callbacks: (Callback & { businessName: string })[];
}> {
  if (q.businessId && !z.string().uuid().safeParse(q.businessId).success) return { messages: [], callbacks: [] };
  const [ms, cs] = await Promise.all([
    db.select({ row: messages, businessName: businesses.name }).from(messages).innerJoin(businesses, eq(businesses.id, messages.businessId))
      .where(q.businessId ? eq(messages.businessId, q.businessId) : undefined).orderBy(desc(messages.createdAt), desc(messages.id)).limit(NEWEST),
    db.select({ row: callbacks, businessName: businesses.name }).from(callbacks).innerJoin(businesses, eq(businesses.id, callbacks.businessId))
      .where(q.businessId ? eq(callbacks.businessId, q.businessId) : undefined).orderBy(desc(callbacks.createdAt), desc(callbacks.id)).limit(NEWEST),
  ]);
  const named = <T,>(rows: { row: T; businessName: string }[]) => rows.map((r) => ({ ...r.row, businessName: r.businessName }));
  return { messages: named(ms), callbacks: named(cs) };
}
