import { and, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { bookings, staff, outbox, type Booking } from '@/db/schema';
import { getAvailableSlots, type AvailabilityInput, type Slot } from './availability';
import { loadAvailabilityInput } from './load-availability';
import { NotFoundError, RuleError, SlotTakenError } from './errors';

export type Actor = 'ai' | 'owner';
const MIN = 60_000;

export async function findSlots(
  db: Db, businessId: string,
  q: { serviceId: string; from: Date; to: Date; staffId?: string; limit?: number; now?: Date; actor?: Actor; excludeBookingId?: string },
): Promise<Slot[]> {
  const loaded = await loadAvailabilityInput(db, businessId, q.serviceId, q.now ?? new Date(), { excludeBookingId: q.excludeBookingId });
  // The owner may book at short notice or far ahead; the AI follows the business's rules. limit 0 = no limit.
  const input = q.actor === 'owner' ? { ...loaded, minNoticeMinutes: 0, maxDaysAhead: 1e5 } : loaded;
  return getAvailableSlots(input, { from: q.from, to: q.to, staffId: q.staffId, limit: q.limit ?? 3 });
}

/** Throws the right error if `staffId` cannot take this service at exactly `startsAt`. */
function assertBookable(input: AvailabilityInput, staffId: string, startsAt: Date, actor: Actor) {
  const member = input.staff.find((s) => s.id === staffId);
  if (!member || !member.serviceIds.includes(input.service.id)) throw new RuleError('staff_cannot_do_service');
  const rules = actor === 'owner' ? { ...input, minNoticeMinutes: -1e7, maxDaysAhead: 1e5 } : input;
  const q = { from: startsAt, to: new Date(startsAt.getTime() + 1), staffId };
  const hit = (i: AvailabilityInput) => getAvailableSlots(i, q).some((s) => s.start.getTime() === startsAt.getTime());
  if (hit(rules)) return;
  if (hit({ ...rules, busy: [] })) throw new SlotTakenError();
  if (actor === 'ai') {
    if (startsAt.getTime() < input.now.getTime() + input.minNoticeMinutes * MIN && hit({ ...rules, busy: [], minNoticeMinutes: -1e7 })) throw new RuleError('min_notice');
    if (hit({ ...rules, busy: [], minNoticeMinutes: -1e7, maxDaysAhead: 1e5 })) throw new RuleError('max_days_ahead');
  }
  throw new RuleError('outside_hours');
}

/** What the outbox keeps about a change. callId is null when it was made by hand. */
const eventPayload = (b: Booking, actor: Actor, callId?: string | null) => ({
  bookingId: b.id, callId: callId ?? null, actor, startsAt: b.startsAt.toISOString(), staffId: b.staffId,
});

type CreateInput = {
  clientId: string; serviceId: string; staffId: string; startsAt: Date; source: 'ai' | 'owner'; actor: Actor;
  callId?: string | null; clientNotes?: string | null; callerAnswers?: Record<string, string>; now?: Date;
};

export async function createBooking(db: Db, businessId: string, b: CreateInput): Promise<Booking> {
  const now = b.now ?? new Date();
  return db.transaction(async (tx) => {
    const [member] = await tx.select({ id: staff.id }).from(staff).where(and(eq(staff.id, b.staffId), eq(staff.businessId, businessId))).for('update');
    if (!member) throw new RuleError('staff_cannot_do_service');
    const input = await loadAvailabilityInput(tx as unknown as Db, businessId, b.serviceId, now);
    assertBookable(input, b.staffId, b.startsAt, b.actor);
    const [row] = await tx.insert(bookings).values({
      businessId, clientId: b.clientId, serviceId: b.serviceId, staffId: b.staffId,
      startsAt: b.startsAt, endsAt: new Date(b.startsAt.getTime() + input.service.durationMinutes * MIN),
      source: b.source, callId: b.callId ?? null, clientNotes: b.clientNotes ?? null, callerAnswers: b.callerAnswers ?? {}, timeSetAt: now,
    }).returning();
    await tx.insert(outbox).values({ businessId, kind: 'booking.created', payload: eventPayload(row, b.actor, b.callId), createdAt: now });
    return row;
  });
}

async function lockBooking(tx: Db, businessId: string, bookingId: string): Promise<Booking> {
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw new NotFoundError();
  const [row] = await tx.select().from(bookings).where(and(eq(bookings.id, bookingId), eq(bookings.businessId, businessId))).for('update');
  if (!row) throw new NotFoundError();
  return row;
}

export async function rescheduleBooking(
  db: Db, businessId: string, bookingId: string, r: { startsAt: Date; staffId?: string; actor: Actor; callId?: string | null; now?: Date },
): Promise<Booking> {
  const now = r.now ?? new Date();
  return db.transaction(async (tx) => {
    const current = await lockBooking(tx as unknown as Db, businessId, bookingId);
    if (current.status !== 'booked') throw new NotFoundError();
    const staffId = r.staffId ?? current.staffId;
    await tx.select({ id: staff.id }).from(staff).where(and(eq(staff.id, staffId), eq(staff.businessId, businessId))).for('update');
    const input = await loadAvailabilityInput(tx as unknown as Db, businessId, current.serviceId, now, { excludeBookingId: bookingId });
    assertBookable(input, staffId, r.startsAt, r.actor);
    const [row] = await tx.update(bookings).set({
      staffId, startsAt: r.startsAt, endsAt: new Date(r.startsAt.getTime() + input.service.durationMinutes * MIN), timeSetAt: now,
    }).where(eq(bookings.id, bookingId)).returning();
    await tx.insert(outbox).values({
      businessId, kind: 'booking.rescheduled', createdAt: now,
      payload: { ...eventPayload(row, r.actor, r.callId), previousStartsAt: current.startsAt.toISOString(), previousStaffId: current.staffId },
    });
    return row;
  });
}

export async function cancelBooking(db: Db, businessId: string, bookingId: string, c: { actor: Actor; callId?: string | null; now?: Date }): Promise<Booking> {
  const now = c.now ?? new Date();
  return db.transaction(async (tx) => {
    const current = await lockBooking(tx as unknown as Db, businessId, bookingId);
    if (current.status === 'cancelled') return current;
    if (c.actor === 'ai') {
      const [{ cancelNoticeMinutes }] = await tx.query.businesses.findMany({ where: (b, { eq: e }) => e(b.id, businessId), columns: { cancelNoticeMinutes: true } });
      if (current.startsAt.getTime() - now.getTime() < cancelNoticeMinutes * MIN) throw new RuleError('cancel_notice');
    }
    const [row] = await tx.update(bookings).set({ status: 'cancelled', cancelledAt: now }).where(eq(bookings.id, bookingId)).returning();
    await tx.insert(outbox).values({ businessId, kind: 'booking.cancelled', payload: eventPayload(row, c.actor, c.callId), createdAt: now });
    return row;
  });
}

export async function saveOwnerNotes(db: Db, businessId: string, bookingId: string, notes: string): Promise<Booking> {
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) throw new NotFoundError();
  const [row] = await db.update(bookings).set({ ownerNotes: notes.trim() || null })
    .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, businessId))).returning();
  if (!row) throw new NotFoundError();
  return row;
}
