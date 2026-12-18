import { describe, it, expect } from 'vitest';
import { createTestDb } from '@/test/db';
import { seedSalon, addBooking, addCall } from '@/test/fixtures';
import { getBooking } from './tenant';
import { NotFoundError } from './errors';

const now = new Date('2027-01-04T12:00:00Z');

describe('getBooking', () => {
  it('returns a booking with client, service, staff and linked call', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const call = await addCall(db, s.biz.id, s.emma.id);
    const b = await addBooking(db, s, new Date('2027-01-05T09:00:00Z'), { callId: call.id });
    const d = await getBooking(db, s.biz.id, b.id, now);
    expect(d.client.name).toBe('Emma Clarke');
    expect(d.service.name).toBe('Cut & colour');
    expect(d.staff.name).toBe('Sarah');
    expect(d.call?.summary).toBe('Wants a shade lighter.');
  });

  it('throws NotFoundError for a booking from another business', async () => {
    const db = await createTestDb();
    const a = await seedSalon(db, 'a');
    const b = await seedSalon(db, 'b');
    const bookingInB = await addBooking(db, b, new Date('2027-01-05T09:00:00Z'));
    await expect(getBooking(db, a.biz.id, bookingInB.id, now)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('counts previous visits excluding cancelled and future bookings', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    for (const d of ['2026-11-01', '2026-11-21', '2026-12-01']) await addBooking(db, s, new Date(`${d}T10:00:00Z`));
    await addBooking(db, s, new Date('2026-12-10T10:00:00Z'), { status: 'cancelled' });
    const future = await addBooking(db, s, new Date('2027-01-20T10:00:00Z'));
    const d = await getBooking(db, s.biz.id, future.id, now);
    expect(d.previousVisits).toBe(3);
    expect(d.lastVisit?.serviceName).toBe('Cut & colour');
    expect(d.lastVisit?.startsAt.toISOString()).toBe('2026-12-01T10:00:00.000Z');
  });
});
