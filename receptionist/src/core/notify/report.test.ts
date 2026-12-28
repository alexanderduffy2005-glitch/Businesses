import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { seedSalon, addCall } from '@/test/fixtures';
import { businesses, inboxItems, messages, outbox } from '@/db/schema';
import type { Db } from '@/db/client';
import { weeklyReport } from './report';
import { render } from './render';

const at = (s: string) => new Date(s);
const now = at('2027-01-11T08:00:00Z'); // the Monday after the week reported on
const WEEK = '2027-01-04';

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>;
beforeEach(async () => {
  db = await createTestDb();
  s = await seedSalon(db);
  await db.update(businesses).set({ notifyEmail: 'owner@example.com' }).where(eq(businesses.id, s.biz.id));
});
const ring = (when: string, over = {}, biz = s.biz.id) => addCall(db, biz, null, { startedAt: at(when), ...over });
const event = (kind: string, when: string, biz = s.biz.id) => db.insert(outbox).values({ businessId: biz, kind, payload: {}, createdAt: at(when) });
async function text() {
  const [m] = await db.insert(messages).values({ businessId: s.biz.id, key: crypto.randomUUID(), groupKey: 'g', audience: 'owner', channel: 'email', kind: 'owner.weekly', dueAt: now, data: { weekStart: WEEK } }).returning();
  return render(db, m, now, 'https://app.test');
}

async function busyFortnight() {
  await ring('2027-01-05T10:05:00Z'); await ring('2027-01-05T10:40:00Z'); await ring('2027-01-06T14:00:00Z');
  await ring('2027-01-10T23:30:00Z'); // Sunday night: in the week, and out of hours
  await ring('2027-01-11T00:30:00Z'); // Monday: the next week
  await ring('2027-01-05T10:30:00Z', { direction: 'outbound' }); // our own call-back
  await ring('2026-12-29T10:00:00Z'); await ring('2027-01-03T23:59:00Z');
  await event('booking.created', '2027-01-05T10:06:00Z'); await event('booking.created', '2027-01-06T10:06:00Z');
  await event('booking.rescheduled', '2027-01-06T10:07:00Z'); await event('booking.cancelled', '2027-01-07T10:06:00Z');
  await event('call.summarised', '2027-01-07T10:06:00Z'); await event('booking.created', '2026-12-29T10:06:00Z');
  await db.insert(inboxItems).values([
    { businessId: s.biz.id, kind: 'lead', body: 'a' }, { businessId: s.biz.id, kind: 'message', body: 'b' },
    { businessId: s.biz.id, kind: 'callback', body: 'c' }, { businessId: s.biz.id, kind: 'message', body: 'd', doneAt: now },
  ]);
}

describe('weekly report', () => {
  it('counts Monday to Sunday in UK time, against the week before', async () => {
    await busyFortnight();
    const other = await seedSalon(db, 'other');
    await ring('2027-01-05T10:05:00Z', {}, other.biz.id);
    await event('booking.created', '2027-01-05T10:05:00Z', other.biz.id);
    expect(await weeklyReport(db, s.biz.id, WEEK)).toEqual({
      week: { calls: 4, booked: 2, moved: 1, cancelled: 1, outsideHours: 1 },
      before: { calls: 2, booked: 1, moved: 0, cancelled: 0, outsideHours: 1 },
      openLeads: 1, openMessages: 2,
      busiest: ['Tuesday 10:00–11:00 (2 calls)', 'Wednesday 14:00–15:00 (1 call)', 'Sunday 23:00–00:00 (1 call)'],
    });
  });

  it('reads as an email, without naming any service', async () => {
    await busyFortnight();
    const r = await text();
    if ('skip' in r) throw new Error(r.skip);
    expect(r.send.subject).toBe('Your week: 4 calls, 2 bookings');
    expect(r.send.text).toContain('Calls answered: 4 (2 the week before)');
    expect(r.send.text).toContain('Leads still open: 1');
    expect(r.send.text).toContain('Tuesday 10:00–11:00 (2 calls)');
    expect(r.send.text).toContain('https://app.test/b/salon/calls');
    expect(r.send.text).not.toMatch(/Cut & colour|Beard trim/);
  });

  it('is not sent for a week when nothing happened, or once switched off', async () => {
    await ring('2026-12-29T10:00:00Z');
    expect(await text()).toEqual({ skip: 'Nothing happened that week' });
    await busyFortnight();
    await db.update(businesses).set({ notificationPrefs: { sms: true, email: true, weeklyReport: false } }).where(eq(businesses.id, s.biz.id));
    expect(await text()).toEqual({ skip: 'Switched off' });
  });
});
