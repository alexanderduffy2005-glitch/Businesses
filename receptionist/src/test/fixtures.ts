import type { Db } from '@/db/client';
import {
  businesses, staff, services, staffServices, openingHours, staffHours, clients, bookings, calls, subscriptions,
} from '@/db/schema';

/** Salon open Mon–Sat 09:00–17:00; Sarah works Mon–Fri 09:00–17:00 and does "Cut & colour" (60 min + 15 buffer). */
export async function seedSalon(db: Db, slug = 'salon') {
  const [biz] = await db.insert(businesses).values({ name: `Salon ${slug}`, slug, stage: 'live' }).returning();
  const [sarah, james] = await db.insert(staff).values([
    { businessId: biz.id, name: 'Sarah', sortOrder: 0 },
    { businessId: biz.id, name: 'James', sortOrder: 1 },
  ]).returning();
  const [cut, trim] = await db.insert(services).values([
    { businessId: biz.id, name: 'Cut & colour', durationMinutes: 60, bufferMinutes: 15, priceText: '£85' },
    { businessId: biz.id, name: 'Beard trim', durationMinutes: 30, priceText: '£18' },
  ]).returning();
  await db.insert(staffServices).values([
    { staffId: sarah.id, serviceId: cut.id },
    { staffId: james.id, serviceId: trim.id },
  ]);
  await db.insert(openingHours).values([0, 1, 2, 3, 4, 5].map((weekday) => ({ businessId: biz.id, weekday, opens: '09:00', closes: '17:00' })));
  await db.insert(staffHours).values([0, 1, 2, 3, 4].flatMap((weekday) => [
    { staffId: sarah.id, weekday, starts: '09:00', ends: '17:00' },
    { staffId: james.id, weekday, starts: '09:00', ends: '17:00' },
  ]));
  const [emma] = await db.insert(clients).values({ businessId: biz.id, name: 'Emma Clarke', phone: '+447700900123' }).returning();
  return { biz, sarah, james, cut, trim, emma };
}

export async function addBooking(db: Db, s: Awaited<ReturnType<typeof seedSalon>>, startsAt: Date, opts: Partial<typeof bookings.$inferInsert> = {}) {
  const [b] = await db.insert(bookings).values({
    businessId: s.biz.id, clientId: s.emma.id, serviceId: s.cut.id, staffId: s.sarah.id,
    startsAt, endsAt: new Date(startsAt.getTime() + 60 * 60000), source: 'ai', ...opts,
  }).returning();
  return b;
}

export async function addCall(db: Db, businessId: string, clientId: string | null, opts: Partial<typeof calls.$inferInsert> = {}) {
  const [c] = await db.insert(calls).values({
    businessId, clientId, fromNumber: '+447700900123', startedAt: new Date('2027-01-03T14:02:00Z'),
    durationSeconds: 192, outcome: 'booked', summary: 'Wants a shade lighter.', ...opts,
  }).returning();
  return c;
}

/** A plan at £99 for 300 minutes, 25p after that, waiting for the owner's card. */
export async function addPlan(db: Db, businessId: string, opts: Partial<typeof subscriptions.$inferInsert> = {}) {
  const [s] = await db.insert(subscriptions).values({ businessId, monthlyPence: 9900, includedMinutes: 300, extraPence: 25, ...opts }).returning();
  return s;
}
