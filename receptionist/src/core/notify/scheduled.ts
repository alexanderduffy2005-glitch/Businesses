/** Messages that are due because of the time, not because something happened. */
import { and, eq, gte, isNotNull, lt } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { bookings, businesses, clients } from '@/db/schema';
import { each } from '../run';
import { addDays, localDate, localDateTime } from '../time';
import { insertClientMessages, insertMessage } from './queue';
import { REMINDER_ENDS, REMINDER_STARTS, atUk } from './timing';

/** Reminds clients about tomorrow's bookings, from 10am. A booking made or moved after that has only just been confirmed. */
export async function queueReminders(db: Db, now: Date): Promise<number> {
  const today = localDate(now), tomorrow = addDays(today, 1);
  const opens = atUk(today, REMINDER_STARTS);
  if (now < opens || now >= atUk(today, REMINDER_ENDS)) return 0;
  const rows = await db.select({ b: bookings, client: clients }).from(bookings).innerJoin(clients, eq(clients.id, bookings.clientId)).where(and(
    eq(bookings.status, 'booked'), lt(bookings.timeSetAt, opens),
    gte(bookings.startsAt, localDateTime(tomorrow)), lt(bookings.startsAt, localDateTime(addDays(tomorrow, 1))),
  ));
  let n = 0;
  await each('reminder for booking', rows.map((r) => ({ ...r, id: r.b.id })), async ({ b, client }) => {
    const startsAt = b.startsAt.toISOString(), key = `reminder:${b.id}:${startsAt}`;
    n += await insertClientMessages(db, client, {
      businessId: b.businessId, groupKey: key, kind: 'client.reminder', bookingId: b.id, dueAt: now, data: { startsAt, staffId: b.staffId },
    }, (channel) => `${key}:${channel}`);
  });
  return n;
}

const isMonday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() === 1;

/** Queues last week's report on Monday from 8am. */
export async function queueWeeklyReports(db: Db, now: Date): Promise<number> {
  const today = localDate(now);
  if (!isMonday(today) || now < atUk(today, 8)) return 0;
  const rows = await db.select({ id: businesses.id, prefs: businesses.notificationPrefs }).from(businesses).where(isNotNull(businesses.notifyEmail));
  let n = 0;
  await each('weekly report for business', rows, async (b) => {
    if (!b.prefs.weeklyReport) return;
    const key = `weekly:${b.id}:${today}`;
    if (await insertMessage(db, { businessId: b.id, key, groupKey: key, audience: 'owner', channel: 'email', kind: 'owner.weekly', dueAt: now, data: { weekStart: addDays(today, -7) } })) n++;
  });
  return n;
}
