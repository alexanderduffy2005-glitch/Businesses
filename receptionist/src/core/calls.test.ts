import { describe, it, expect } from 'vitest';
import { createTestDb } from '@/test/db';
import { seedSalon, addCall, addBooking } from '@/test/fixtures';
import { listCalls, getCall } from './calls';
import { NotFoundError } from './errors';

describe('calls', () => {
  it('lists newest first, 25 per page, and filters by outcome', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    for (let i = 0; i < 30; i++) {
      await addCall(db, s.biz.id, s.emma.id, { startedAt: new Date(Date.UTC(2027, 0, 1, 9, i)), outcome: i % 3 === 0 ? 'faq' : 'booked' });
    }
    const p1 = await listCalls(db, s.biz.id, {});
    expect(p1.total).toBe(30);
    expect(p1.rows).toHaveLength(25);
    expect(p1.rows[0].startedAt.toISOString()).toBe('2027-01-01T09:29:00.000Z');
    expect(p1.rows[0].clientName).toBe('Emma Clarke');
    expect(p1.rows[0].direction).toBe('inbound');
    expect((await listCalls(db, s.biz.id, { page: 2 })).rows).toHaveLength(5);
    const faq = await listCalls(db, s.biz.id, { outcome: 'faq' });
    expect(faq.total).toBe(10);
    expect(faq.rows.every((r) => r.outcome === 'faq')).toBe(true);
  });

  it('getCall includes the linked booking and hides other businesses', async () => {
    const db = await createTestDb();
    const a = await seedSalon(db, 'a');
    const b = await seedSalon(db, 'b');
    const call = await addCall(db, a.biz.id, a.emma.id);
    const booking = await addBooking(db, a, new Date('2027-01-05T09:00:00Z'), { callId: call.id });
    const d = await getCall(db, a.biz.id, call.id);
    expect(d.bookingId).toBe(booking.id);
    expect(d.clientName).toBe('Emma Clarke');
    await expect(getCall(db, b.biz.id, call.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
