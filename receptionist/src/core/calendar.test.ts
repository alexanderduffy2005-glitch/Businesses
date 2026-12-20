import { describe, it, expect } from 'vitest';
import { createTestDb } from '@/test/db';
import { seedSalon, addBooking } from '@/test/fixtures';
import { getCalendar } from './calendar';
import { eq } from 'drizzle-orm';
import { staff } from '@/db/schema';

describe('getCalendar', () => {
  it('shows this business\'s booked appointments for the day, per staff', async () => {
    const db = await createTestDb();
    const a = await seedSalon(db, 'a');
    const b = await seedSalon(db, 'b');
    await addBooking(db, a, new Date('2027-01-05T09:00:00Z'));
    await addBooking(db, a, new Date('2027-01-05T11:00:00Z'), { status: 'cancelled' });
    await addBooking(db, a, new Date('2027-01-06T09:00:00Z'));
    await addBooking(db, b, new Date('2027-01-05T10:00:00Z'));
    const c = await getCalendar(db, a.biz.id, { date: '2027-01-05', view: 'day' });
    expect(c.days).toEqual(['2027-01-05']);
    expect(c.staff.map((s) => s.name)).toEqual(['Sarah', 'James']);
    expect(c.bookings).toHaveLength(1);
    expect(c.bookings[0]).toMatchObject({ clientName: 'Emma Clarke', serviceName: 'Cut & colour', staffId: a.sarah.id });
    expect([c.startHour, c.endHour]).toEqual([9, 17]);
  });

  it('week view runs Monday to Sunday around the date', async () => {
    const db = await createTestDb();
    const a = await seedSalon(db);
    await addBooking(db, a, new Date('2027-01-06T09:00:00Z'));
    const c = await getCalendar(db, a.biz.id, { date: '2027-01-07', view: 'week' });
    expect(c.days[0]).toBe('2027-01-04');
    expect(c.days).toHaveLength(7);
    expect(c.bookings).toHaveLength(1);
  });

  it('widens the hours to fit a booking outside opening times', async () => {
    const db = await createTestDb();
    const a = await seedSalon(db);
    await addBooking(db, a, new Date('2027-01-05T07:30:00Z'));
    const c = await getCalendar(db, a.biz.id, { date: '2027-01-05', view: 'day' });
    expect(c.startHour).toBe(7);
  });

  it('keeps a column for an inactive staff member who still has bookings that day', async () => {
    const db = await createTestDb();
    const a = await seedSalon(db);
    await addBooking(db, a, new Date('2027-01-05T09:00:00Z'));
    await db.update(staff).set({ active: false }).where(eq(staff.id, a.sarah.id));
    const day = await getCalendar(db, a.biz.id, { date: '2027-01-05', view: 'day' });
    expect(day.staff.map((s) => s.name)).toEqual(['Sarah', 'James']);
    const empty = await getCalendar(db, a.biz.id, { date: '2027-01-06', view: 'day' });
    expect(empty.staff.map((s) => s.name)).toEqual(['James']);
  });
});
