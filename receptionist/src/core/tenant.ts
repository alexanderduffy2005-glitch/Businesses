import { and, eq, lt, ne, desc, count } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { bookings, clients, services, staff, calls, type Booking, type Client, type Service, type Staff, type CallRow } from '@/db/schema';
import { DELETED } from './clients';
import { NotFoundError } from './errors';

export type BookingDetail = {
  booking: Booking;
  client: Client;
  service: Service;
  staff: Staff;
  call: CallRow | null;
  previousVisits: number;
  lastVisit: { startsAt: Date; serviceName: string } | null;
};

/** A booking of this business, with everything the detail panel shows. Another business's booking is "not found". */
export async function getBooking(db: Db, businessId: string, bookingId: string, now: Date = new Date()): Promise<BookingDetail> {
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw new NotFoundError();
  const [row] = await db.select({ booking: bookings, client: clients, service: services, staff, call: calls })
    .from(bookings)
    .innerJoin(clients, eq(clients.id, bookings.clientId))
    .innerJoin(services, eq(services.id, bookings.serviceId))
    .innerJoin(staff, eq(staff.id, bookings.staffId))
    .leftJoin(calls, eq(calls.id, bookings.callId))
    .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, businessId)));
  if (!row) throw new NotFoundError();

  // The deleted client stands in for many people, so has no history of its own.
  if (row.client.phone === DELETED) return { ...row, previousVisits: 0, lastVisit: null };
  const past = and(
    eq(bookings.businessId, businessId), eq(bookings.clientId, row.client.id),
    eq(bookings.status, 'booked'), lt(bookings.startsAt, now), ne(bookings.id, bookingId),
  );
  const [{ n }] = await db.select({ n: count() }).from(bookings).where(past);
  const [last] = await db.select({ startsAt: bookings.startsAt, serviceName: services.name })
    .from(bookings).innerJoin(services, eq(services.id, bookings.serviceId))
    .where(past).orderBy(desc(bookings.startsAt)).limit(1);
  return { ...row, previousVisits: Number(n), lastVisit: last ?? null };
}
