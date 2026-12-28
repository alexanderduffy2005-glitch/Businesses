import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { breakRow, createTestDb } from '@/test/db';
import { seedSalon, addBooking } from '@/test/fixtures';
import { bookings, businesses, clients, messages } from '@/db/schema';
import type { Db } from '@/db/client';
import { queueReminders, queueWeeklyReports } from './scheduled';

const at = (s: string) => new Date(s);
const TUE10 = at('2027-01-05T10:00:00Z');
const LAST_WEEK = at('2026-12-28T12:00:00Z');

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>;
beforeEach(async () => {
  db = await createTestDb();
  s = await seedSalon(db);
  await db.update(clients).set({ email: 'emma@example.com' }).where(eq(clients.id, s.emma.id));
});
const all = () => db.select().from(messages);

describe('reminders', () => {
  it('go out from 10am the day before, once', async () => {
    const b = await addBooking(db, s, TUE10, { timeSetAt: LAST_WEEK });
    expect(await queueReminders(db, at('2027-01-04T09:59:00Z'))).toBe(0);
    expect(await queueReminders(db, at('2027-01-04T10:00:00Z'))).toBe(2);
    expect(await queueReminders(db, at('2027-01-04T10:01:00Z'))).toBe(0);
    const rows = await all();
    expect(rows.map((m) => [m.kind, m.channel, m.status]).sort()).toEqual([['client.reminder', 'email', 'queued'], ['client.reminder', 'sms', 'queued']]);
    expect(rows[0]).toMatchObject({ bookingId: b.id, audience: 'client', dueAt: at('2027-01-04T10:00:00Z'),
      data: { startsAt: TUE10.toISOString(), staffId: s.sarah.id } });
  });

  it('are not sent if the sender was down until the evening', async () => {
    await addBooking(db, s, TUE10, { timeSetAt: LAST_WEEK });
    expect(await queueReminders(db, at('2027-01-04T20:00:00Z'))).toBe(0);
    expect(await queueReminders(db, at('2027-01-04T19:59:00Z'))).toBe(2);
  });

  it('are not sent for a booking made or moved after 10am the day before', async () => {
    const b = await addBooking(db, s, TUE10, { timeSetAt: at('2027-01-04T10:30:00Z') });
    expect(await queueReminders(db, at('2027-01-04T10:31:00Z'))).toBe(0);
    await db.update(bookings).set({ timeSetAt: at('2027-01-04T09:59:00Z') }).where(eq(bookings.id, b.id));
    expect(await queueReminders(db, at('2027-01-04T10:31:00Z'))).toBe(2);
  });

  it('follow a booking that moves, and stop for one that is cancelled', async () => {
    const b = await addBooking(db, s, TUE10, { timeSetAt: LAST_WEEK });
    await db.update(bookings).set({ startsAt: at('2027-01-08T10:00:00Z') }).where(eq(bookings.id, b.id));
    expect(await queueReminders(db, at('2027-01-04T10:00:00Z'))).toBe(0);
    expect(await queueReminders(db, at('2027-01-07T10:00:00Z'))).toBe(2);
    await db.delete(messages);
    await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, b.id));
    expect(await queueReminders(db, at('2027-01-07T10:05:00Z'))).toBe(0);
  });

  it('keep to 10am UK time when the clocks change', async () => {
    // Clocks go forward at 01:00 on Sunday 28 March 2027.
    await addBooking(db, s, at('2027-03-28T09:00:00Z'), { timeSetAt: LAST_WEEK });
    expect(await queueReminders(db, at('2027-03-27T09:59:00Z'))).toBe(0);
    expect(await queueReminders(db, at('2027-03-27T10:00:00Z'))).toBe(2);
    await addBooking(db, s, at('2027-03-29T09:00:00Z'), { timeSetAt: LAST_WEEK });
    expect(await queueReminders(db, at('2027-03-28T08:59:00Z'))).toBe(0);
    expect(await queueReminders(db, at('2027-03-28T09:00:00Z'))).toBe(2);
  });

  it('record why a client cannot be reminded', async () => {
    await db.update(clients).set({ phone: '+441632960555', email: null }).where(eq(clients.id, s.emma.id));
    await addBooking(db, s, TUE10, { timeSetAt: LAST_WEEK });
    await queueReminders(db, at('2027-01-04T10:00:00Z'));
    expect((await all()).map((m) => m.status)).toEqual(['skipped', 'skipped']);
  });
});

describe('weekly reports', () => {
  const setup = (over = {}) => db.update(businesses).set({ notifyEmail: 'owner@example.com', ...over }).where(eq(businesses.id, s.biz.id));

  it('are queued once, on Monday from 8am, for the week before', async () => {
    await setup();
    expect(await queueWeeklyReports(db, at('2027-01-04T07:59:00Z'))).toBe(0);
    expect(await queueWeeklyReports(db, at('2027-01-04T08:00:00Z'))).toBe(1);
    expect(await queueWeeklyReports(db, at('2027-01-04T08:01:00Z'))).toBe(0);
    expect(await queueWeeklyReports(db, at('2027-01-05T08:00:00Z'))).toBe(0);
    expect((await all())[0]).toMatchObject({ kind: 'owner.weekly', channel: 'email', audience: 'owner', data: { weekStart: '2026-12-28' } });
    expect(await queueWeeklyReports(db, at('2027-01-11T08:00:00Z'))).toBe(1);
  });

  it('are not queued without an email address or with the switch off', async () => {
    expect(await queueWeeklyReports(db, at('2027-01-04T08:00:00Z'))).toBe(0);
    await setup({ notificationPrefs: { sms: true, email: true, weeklyReport: false } });
    expect(await queueWeeklyReports(db, at('2027-01-04T08:00:00Z'))).toBe(0);
  });
});

describe('one bad row', () => {
  it('does not stop the other reminders or reports', async () => {
    const bad = await addBooking(db, s, TUE10, { timeSetAt: LAST_WEEK });
    await addBooking(db, s, at('2027-01-05T13:00:00Z'), { timeSetAt: LAST_WEEK });
    await breakRow(db, 'messages', 'booking_id', bad.id);
    expect(await queueReminders(db, at('2027-01-04T10:00:00Z'))).toBe(2);
  });
});
