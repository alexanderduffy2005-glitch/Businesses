/** The owner's weekly report: Monday to Sunday, UK time, against the week before. */
import { TZDate } from '@date-fns/tz';
import { and, count, eq, gte, isNull, lt } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { calls, inboxItems, outbox } from '@/db/schema';
import { TIMEZONE } from '../availability';
import { isOpenAt, loadOpening } from '../opening';
import { WEEKDAYS, addDays, localDateTime } from '../time';
import type { EmailPart } from './format';

export type WeekNumbers = { calls: number; booked: number; moved: number; cancelled: number; outsideHours: number };
export type Report = { week: WeekNumbers; before: WeekNumbers; openLeads: number; openMessages: number; busiest: string[] };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const hour = (h: number) => `${String(h % 24).padStart(2, '0')}:00`;

/** The three busiest hours, busiest first, then in the order of the week. */
function busiest(times: Date[]): string[] {
  const counts = new Map<number, number>();
  for (const t of times) {
    const z = new TZDate(t.getTime(), TIMEZONE);
    const slot = ((z.getDay() + 6) % 7) * 24 + z.getHours();
    counts.set(slot, (counts.get(slot) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 3)
    .map(([slot, n]) => `${WEEKDAYS[Math.floor(slot / 24)]} ${hour(slot % 24)}–${hour(slot % 24 + 1)} (${plural(n, 'call')})`);
}

export async function weeklyReport(db: Db, businessId: string, weekStart: string): Promise<Report> {
  const opening = await loadOpening(db, businessId);
  const numbers = async (monday: string) => {
    const from = localDateTime(monday), to = localDateTime(addDays(monday, 7));
    const rang = (await db.select({ at: calls.startedAt }).from(calls)
      .where(and(eq(calls.businessId, businessId), eq(calls.direction, 'inbound'), gte(calls.startedAt, from), lt(calls.startedAt, to)))).map((c) => c.at);
    const changes = new Map((await db.select({ kind: outbox.kind, n: count() }).from(outbox)
      .where(and(eq(outbox.businessId, businessId), gte(outbox.createdAt, from), lt(outbox.createdAt, to))).groupBy(outbox.kind)).map((r) => [r.kind, Number(r.n)]));
    const week: WeekNumbers = {
      calls: rang.length, booked: changes.get('booking.created') ?? 0, moved: changes.get('booking.rescheduled') ?? 0,
      cancelled: changes.get('booking.cancelled') ?? 0, outsideHours: rang.filter((t) => !isOpenAt(opening, t)).length,
    };
    return { week, rang };
  };
  const { week, rang } = await numbers(weekStart);
  const { week: before } = await numbers(addDays(weekStart, -7));
  const open = new Map((await db.select({ kind: inboxItems.kind, n: count() }).from(inboxItems)
    .where(and(eq(inboxItems.businessId, businessId), isNull(inboxItems.doneAt))).groupBy(inboxItems.kind)).map((r) => [r.kind, Number(r.n)]));
  return { week, before, openLeads: open.get('lead') ?? 0, openMessages: (open.get('message') ?? 0) + (open.get('callback') ?? 0), busiest: busiest(rang) };
}

/** The report as an email, or null when there is nothing to report. */
export function reportWords(r: Report, dashboard: string): { head: string; parts: EmailPart[] } | null {
  const { week: w, before: b } = r;
  if (!w.calls && !w.booked && !w.moved && !w.cancelled) return null;
  const row = (label: string, k: keyof WeekNumbers): [string, string] => [label, `${w[k]} (${b[k]} the week before)`];
  return {
    head: `Your week: ${plural(w.calls, 'call')}, ${plural(w.booked, 'booking')}`,
    parts: [
      { rows: [row('Calls answered', 'calls'), row('Calls outside opening hours', 'outsideHours'), row('Bookings made', 'booked'), row('Bookings moved', 'moved'), row('Bookings cancelled', 'cancelled')] },
      { heading: 'Waiting for you', rows: [['Leads still open', String(r.openLeads)], ['Messages still open', String(r.openMessages)]] },
      { heading: 'Busiest times', list: r.busiest },
      { link: { label: 'Open your calls', url: dashboard } },
    ],
  };
}
