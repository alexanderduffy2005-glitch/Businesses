import { and, asc, eq, gte, lt } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { bookings, clients, services, staff, openingHours } from '@/db/schema';
import { localDateTime, addDays, localDate } from './time';
import { parseClock, localWeekday, localMidnight } from './availability';

export type CalendarBooking = {
  id: string; staffId: string; clientName: string; serviceName: string; source: 'ai' | 'owner'; startsAt: Date; endsAt: Date;
};
export type CalendarData = {
  staff: { id: string; name: string }[];
  days: string[];
  startHour: number;
  endHour: number;
  bookings: CalendarBooking[];
};

const weekdayOf = (date: string) => localWeekday(localMidnight(localDateTime(date)));

export async function getCalendar(db: Db, businessId: string, q: { date: string; view: 'day' | 'week' }): Promise<CalendarData> {
  const first = q.view === 'week' ? addDays(q.date, -weekdayOf(q.date)) : q.date;
  const days = Array.from({ length: q.view === 'week' ? 7 : 1 }, (_, i) => addDays(first, i));
  const from = localDateTime(days[0]);
  const to = localDateTime(addDays(days.at(-1)!, 1));

  const rows = await db.select({
    id: bookings.id, staffId: bookings.staffId, clientName: clients.name, serviceName: services.name,
    source: bookings.source, startsAt: bookings.startsAt, endsAt: bookings.endsAt,
  }).from(bookings)
    .innerJoin(clients, eq(clients.id, bookings.clientId))
    .innerJoin(services, eq(services.id, bookings.serviceId))
    .where(and(eq(bookings.businessId, businessId), eq(bookings.status, 'booked'), gte(bookings.startsAt, from), lt(bookings.startsAt, to)))
    .orderBy(asc(bookings.startsAt));

  // Active staff, plus anyone no longer taking bookings who still has bookings on screen.
  const withBookings = new Set(rows.map((r) => r.staffId));
  const staffRows = (await db.select({ id: staff.id, name: staff.name, active: staff.active }).from(staff)
    .where(eq(staff.businessId, businessId)).orderBy(asc(staff.sortOrder), asc(staff.name)))
    .filter((m) => m.active || withBookings.has(m.id)).map(({ id, name }) => ({ id, name }));

  const weekdays = new Set(days.map(weekdayOf));
  const open = (await db.select().from(openingHours).where(eq(openingHours.businessId, businessId))).filter((h) => weekdays.has(h.weekday));
  let start = open.length ? Math.floor(Math.min(...open.map((h) => parseClock(h.opens))) / 60) : 8;
  let end = open.length ? Math.ceil(Math.max(...open.map((h) => parseClock(h.closes))) / 60) : 18;
  for (const b of rows) {
    const minutesFrom = (d: Date) => (d.getTime() - localDateTime(localDate(b.startsAt)).getTime()) / 60000;
    start = Math.min(start, Math.floor(minutesFrom(b.startsAt) / 60));
    end = Math.max(end, Math.min(24, Math.ceil(minutesFrom(b.endsAt) / 60)));
  }
  return { staff: staffRows, days, startHour: start, endHour: end, bookings: rows };
}
