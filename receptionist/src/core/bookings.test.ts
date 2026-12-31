import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { addCall, seedSalon } from '@/test/fixtures';
import { outbox, staffServices } from '@/db/schema';
import { createBooking, rescheduleBooking, cancelBooking, findSlots, saveOwnerNotes } from './bookings';
import { NotFoundError } from './errors';
import { SlotTakenError, RuleError } from './errors';

const now = new Date('2027-01-04T08:00:00Z'); // Monday 08:00
const at = (hm: string, day = '2027-01-05') => new Date(`${day}T${hm}:00Z`);

async function setup() {
  const db = await createTestDb();
  const s = await seedSalon(db);
  const base = { clientId: s.emma.id, serviceId: s.cut.id, staffId: s.sarah.id, now };
  return { db, s, base };
}

describe('bookings', () => {
  it('books a free slot and writes a booking.created outbox row', async () => {
    const { db, s, base } = await setup();
    const b = await createBooking(db, s.biz.id, { ...base, startsAt: at('10:00'), source: 'ai', actor: 'ai' });
    expect(b.endsAt.toISOString()).toBe('2027-01-05T11:00:00.000Z');
    const rows = await db.select().from(outbox).where(eq(outbox.businessId, s.biz.id));
    expect(rows.map((r) => [r.kind, r.payload.bookingId])).toEqual([['booking.created', b.id]]);
  });

  it('rejects a second booking for the same staff and time', async () => {
    const { db, s, base } = await setup();
    await createBooking(db, s.biz.id, { ...base, startsAt: at('10:00'), source: 'ai', actor: 'ai' });
    await expect(createBooking(db, s.biz.id, { ...base, startsAt: at('10:30'), source: 'owner', actor: 'owner' })).rejects.toBeInstanceOf(SlotTakenError);
  });

  it('only one of two simultaneous bookings succeeds', async () => {
    const { db, s, base } = await setup();
    const results = await Promise.allSettled([
      createBooking(db, s.biz.id, { ...base, startsAt: at('10:00'), source: 'ai', actor: 'ai' }),
      createBooking(db, s.biz.id, { ...base, startsAt: at('10:00'), source: 'owner', actor: 'owner' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(SlotTakenError);
  });

  it('AI must respect minimum notice; owner may override it but not opening hours', async () => {
    const { db, s, base } = await setup();
    await expect(createBooking(db, s.biz.id, { ...base, startsAt: at('09:00', '2027-01-04'), source: 'ai', actor: 'ai' }))
      .rejects.toMatchObject({ code: 'min_notice' });
    await expect(createBooking(db, s.biz.id, { ...base, startsAt: at('09:00', '2027-01-04'), source: 'owner', actor: 'owner' })).resolves.toBeDefined();
    await expect(createBooking(db, s.biz.id, { ...base, startsAt: at('16:30'), source: 'owner', actor: 'owner' }))
      .rejects.toMatchObject({ code: 'outside_hours' });
  });

  it('AI cannot cancel inside the cancellation notice; owner can', async () => {
    const { db, s, base } = await setup();
    const b = await createBooking(db, s.biz.id, { ...base, startsAt: at('10:00', '2027-01-04'), source: 'ai', actor: 'ai' });
    await expect(cancelBooking(db, s.biz.id, b.id, { actor: 'ai', now })).rejects.toMatchObject({ code: 'cancel_notice' });
    const c = await cancelBooking(db, s.biz.id, b.id, { actor: 'owner', now });
    expect(c.status).toBe('cancelled');
    expect(c.cancelledAt).not.toBeNull();
    const kinds = (await db.select().from(outbox)).map((r) => r.kind);
    expect(kinds).toEqual(['booking.created', 'booking.cancelled']);
  });

  it('AI cannot book a staff member who does not do the service', async () => {
    const { db, s, base } = await setup();
    const err = await createBooking(db, s.biz.id, { ...base, staffId: s.james.id, startsAt: at('10:00'), source: 'ai', actor: 'ai' }).catch((e) => e);
    expect(err).toBeInstanceOf(RuleError);
    expect(err.code).toBe('staff_cannot_do_service');
  });

  it('reschedule into its own current slot plus 15 minutes succeeds', async () => {
    const { db, s, base } = await setup();
    const b = await createBooking(db, s.biz.id, { ...base, startsAt: at('10:00'), source: 'ai', actor: 'ai' });
    const r = await rescheduleBooking(db, s.biz.id, b.id, { startsAt: at('10:15'), actor: 'ai', now });
    expect(r.startsAt.toISOString()).toBe('2027-01-05T10:15:00.000Z');
    expect(r.endsAt.toISOString()).toBe('2027-01-05T11:15:00.000Z');
    expect((await db.select().from(outbox)).map((x) => x.kind)).toContain('booking.rescheduled');
  });

  it('findSlots returns at most 3 by default and skips booked time', async () => {
    const { db, s, base } = await setup();
    await createBooking(db, s.biz.id, { ...base, startsAt: at('10:00', '2027-01-04'), source: 'ai', actor: 'ai' });
    const slots = await findSlots(db, s.biz.id, { serviceId: s.cut.id, from: at('00:00', '2027-01-04'), to: at('00:00', '2027-01-05'), now });
    expect(slots.map((x) => x.start.toISOString().slice(11, 16))).toEqual(['11:15', '11:30', '11:45']);
  });

  it('saves owner notes only within the business', async () => {
    const { db, s, base } = await setup();
    const other = await seedSalon(db, 'other');
    const b = await createBooking(db, s.biz.id, { ...base, startsAt: at('10:00'), source: 'ai', actor: 'ai' });
    expect((await saveOwnerNotes(db, s.biz.id, b.id, '  Prefers tea  ')).ownerNotes).toBe('Prefers tea');
    await expect(saveOwnerNotes(db, other.biz.id, b.id, 'x')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('findSlots for the owner ignores minimum notice', async () => {
    const { db, s } = await setup();
    const q = { serviceId: s.cut.id, from: at('00:00', '2027-01-04'), to: at('00:00', '2027-01-05'), now, limit: 0 };
    expect((await findSlots(db, s.biz.id, q))[0].start.toISOString().slice(11, 16)).toBe('10:00');
    expect((await findSlots(db, s.biz.id, { ...q, actor: 'owner' }))[0].start.toISOString().slice(11, 16)).toBe('09:00');
  });

  it('findSlots can ignore the booking being moved', async () => {
    const { db, s, base } = await setup();
    const b = await createBooking(db, s.biz.id, { ...base, startsAt: at('10:00'), source: 'ai', actor: 'ai' });
    const q = { serviceId: s.cut.id, from: at('10:00'), to: at('10:30'), now, limit: 0 };
    expect(await findSlots(db, s.biz.id, q)).toHaveLength(0);
    expect((await findSlots(db, s.biz.id, { ...q, excludeBookingId: b.id })).map((x) => x.start.toISOString().slice(11, 16))).toEqual(['10:00', '10:15']);
  });

  it('every change records what the messages need, and when the time was set', async () => {
    const { db, s, base } = await setup();
    await db.insert(staffServices).values({ staffId: s.james.id, serviceId: s.cut.id });
    const call = await addCall(db, s.biz.id, s.emma.id);
    const b = await createBooking(db, s.biz.id, { ...base, startsAt: at('10:00'), source: 'ai', actor: 'ai', callId: call.id });
    expect(b.timeSetAt).toEqual(now);
    const later = new Date('2027-01-04T09:00:00Z');
    const moved = await rescheduleBooking(db, s.biz.id, b.id, { startsAt: at('12:00'), staffId: s.james.id, actor: 'owner', now: later });
    expect(moved.timeSetAt).toEqual(later);
    await cancelBooking(db, s.biz.id, b.id, { actor: 'owner', now: later, callId: call.id });
    const rows = await db.select().from(outbox);
    expect(rows.map((r) => r.payload)).toEqual([
      { bookingId: b.id, callId: call.id, actor: 'ai', startsAt: '2027-01-05T10:00:00.000Z', staffId: s.sarah.id },
      { bookingId: b.id, callId: null, actor: 'owner', startsAt: '2027-01-05T12:00:00.000Z', staffId: s.james.id,
        previousStartsAt: '2027-01-05T10:00:00.000Z', previousStaffId: s.sarah.id },
      { bookingId: b.id, callId: call.id, actor: 'owner', startsAt: '2027-01-05T12:00:00.000Z', staffId: s.james.id },
    ]);
    expect(rows.map((r) => r.createdAt)).toEqual([now, later, later]);
  });
});
