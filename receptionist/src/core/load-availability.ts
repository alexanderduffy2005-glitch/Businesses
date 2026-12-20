import { and, eq, gte, inArray, ne } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { businesses, services, staff, staffServices, staffHours, openingHours, closures, bookings } from '@/db/schema';
import { NotFoundError } from './errors';
import { TIMEZONE, type AvailabilityInput } from './availability';

const DAY = 86_400_000;

/** Everything the availability engine needs for one service, read from the database. */
export async function loadAvailabilityInput(
  db: Db, businessId: string, serviceId: string, now: Date, opts: { excludeBookingId?: string } = {},
): Promise<AvailabilityInput> {
  const [biz] = await db.select().from(businesses).where(eq(businesses.id, businessId));
  const [service] = await db.select().from(services).where(and(eq(services.id, serviceId), eq(services.businessId, businessId), eq(services.active, true)));
  if (!biz || !service) throw new NotFoundError();

  const staffRows = await db.select().from(staff).where(and(eq(staff.businessId, businessId), eq(staff.active, true))).orderBy(staff.sortOrder, staff.name);
  const ids = staffRows.map((s) => s.id);
  const links = ids.length ? await db.select().from(staffServices).where(inArray(staffServices.staffId, ids)) : [];
  const hours = ids.length ? await db.select().from(staffHours).where(inArray(staffHours.staffId, ids)) : [];
  const open = await db.select().from(openingHours).where(eq(openingHours.businessId, businessId));
  const since = new Date(now.getTime() - DAY);
  const closed = await db.select().from(closures).where(and(eq(closures.businessId, businessId), gte(closures.endsAt, since)));
  const busyRows = await db.select({ staffId: bookings.staffId, start: bookings.startsAt, end: bookings.endsAt, buffer: services.bufferMinutes })
    .from(bookings).innerJoin(services, eq(services.id, bookings.serviceId))
    .where(and(
      eq(bookings.businessId, businessId), eq(bookings.status, 'booked'), gte(bookings.endsAt, since),
      opts.excludeBookingId ? ne(bookings.id, opts.excludeBookingId) : undefined,
    ));

  return {
    now, timezone: TIMEZONE,
    minNoticeMinutes: biz.minNoticeMinutes, maxDaysAhead: biz.maxDaysAhead,
    openingHours: open.map((h) => ({ weekday: h.weekday, opens: h.opens, closes: h.closes })),
    staff: staffRows.map((s) => ({
      id: s.id,
      serviceIds: links.filter((l) => l.staffId === s.id).map((l) => l.serviceId),
      hours: hours.filter((h) => h.staffId === s.id).map((h) => ({ weekday: h.weekday, starts: h.starts, ends: h.ends })),
    })),
    closures: closed.map((c) => ({ staffId: c.staffId, start: c.startsAt, end: c.endsAt })),
    busy: busyRows.map((b) => ({ staffId: b.staffId, start: b.start, end: new Date(b.end.getTime() + b.buffer * 60_000) })),
    service: { id: service.id, durationMinutes: service.durationMinutes, bufferMinutes: service.bufferMinutes },
  };
}
