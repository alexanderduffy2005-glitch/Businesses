import { describe, it, expect, vi } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { seedSalon, addBooking, addCall } from '@/test/fixtures';
import { businesses, clients, messages, outbox, staff, staffServices, type CallAction, type JobSheet } from '@/db/schema';
import type { Db } from '@/db/client';
import { cancelBooking, createBooking, rescheduleBooking } from '../bookings';
import { processOutbox } from './queue';

const now = new Date('2027-01-04T08:00:00Z'); // Monday 08:00
const at = (s: string) => new Date(s);
const sheet: JobSheet = { headline: 'Cut & colour, Emma, Tue 10:00', wants: 'A cut.', todo: [], where: null, when: null, details: [], promised: [], urgency: 'normal', resolved: true };

async function setup(slug = 'salon', db?: Db) {
  db ??= await createTestDb();
  const s = await seedSalon(db, slug);
  await db.update(businesses).set({ notifyMobile: '+447700900001', notifyEmail: 'owner@example.com' }).where(eq(businesses.id, s.biz.id));
  await db.update(staff).set({ mobile: '+447700900002', email: 'sarah@example.com', sendJobSheets: true }).where(eq(staff.id, s.sarah.id));
  await db.update(staff).set({ mobile: '+447700900003', sendJobSheets: true }).where(eq(staff.id, s.james.id));
  await db.update(clients).set({ email: 'emma@example.com' }).where(eq(clients.id, s.emma.id));
  await db.insert(staffServices).values({ staffId: s.james.id, serviceId: s.cut.id });
  return { db, s };
}
type World = Awaited<ReturnType<typeof setup>>;

const book = ({ db, s }: World, callId: string | null = null) => createBooking(db, s.biz.id, {
  clientId: s.emma.id, serviceId: s.cut.id, staffId: s.sarah.id, startsAt: at('2027-01-05T10:00:00Z'), source: callId ? 'ai' : 'owner', actor: callId ? 'ai' : 'owner', callId, now,
});
async function summarised({ db, s }: World, actions: CallAction[], over: Partial<JobSheet> = {}) {
  const call = await addCall(db, s.biz.id, s.emma.id, { actions, jobSheet: { ...sheet, ...over }, summaryStatus: 'done' });
  await db.insert(outbox).values({ businessId: s.biz.id, kind: 'call.summarised', payload: { callId: call.id } });
  return call;
}
const all = (db: Db) => db.select().from(messages).orderBy(asc(messages.audience), asc(messages.kind), asc(messages.channel), asc(messages.to));
const brief = async (w: World) => {
  const names = new Map([[w.s.sarah.id, 'Sarah'], [w.s.james.id, 'James']]);
  return (await all(w.db)).map((m) => [m.kind, m.channel, m.staffId ? names.get(m.staffId) : null, m.status].filter(Boolean).join(' ')).sort();
};
const clear = (db: Db) => db.delete(messages);

describe('turning events into messages', () => {
  it('a booking made on a call confirms to the client only: the job sheet tells everyone else', async () => {
    const w = await setup();
    const call = await addCall(w.db, w.s.biz.id, w.s.emma.id);
    const b = await book(w, call.id);
    expect(await processOutbox(w.db, now)).toBe(1);
    expect(await brief(w)).toEqual(['client.booked email queued', 'client.booked sms queued']);
    const [m] = await all(w.db);
    expect(m).toMatchObject({ bookingId: b.id, dueAt: now, data: { startsAt: '2027-01-05T10:00:00.000Z', staffId: w.s.sarah.id } });
    expect(new Set((await all(w.db)).map((x) => x.groupKey)).size).toBe(1);
  });

  it('a booking made by hand also tells the staff member', async () => {
    const w = await setup();
    await book(w);
    await processOutbox(w.db, now);
    expect(await brief(w)).toEqual([
      'client.booked email queued', 'client.booked sms queued', 'staff.booked email Sarah queued', 'staff.booked sms Sarah queued',
    ]);
  });

  it('moving a booking to someone else tells both of them', async () => {
    const w = await setup();
    const b = await book(w);
    await processOutbox(w.db, now);
    await clear(w.db);
    await rescheduleBooking(w.db, w.s.biz.id, b.id, { startsAt: at('2027-01-05T12:00:00Z'), staffId: w.s.james.id, actor: 'owner', now });
    await processOutbox(w.db, now);
    expect(await brief(w)).toEqual([
      'client.moved email queued', 'client.moved sms queued', 'staff.gone email Sarah queued', 'staff.gone sms Sarah queued', 'staff.moved sms James queued',
    ]);
    // Sarah is told about the time she knew; James's text can tell that the booking is new to him.
    expect((await all(w.db)).find((m) => m.kind === 'staff.gone')!.data).toEqual({
      startsAt: '2027-01-05T12:00:00.000Z', staffId: w.s.james.id, previousStartsAt: '2027-01-05T10:00:00.000Z', previousStaffId: w.s.sarah.id,
      hold: { startsAt: '2027-01-05T10:00:00.000Z' }, // the time she knew: that is the one she might set off for
    });
  });

  it('a move on a call tells the person who lost the booking; the job sheet tells the other', async () => {
    const w = await setup();
    const call = await addCall(w.db, w.s.biz.id, w.s.emma.id);
    const b = await book(w, call.id);
    await processOutbox(w.db, now);
    await clear(w.db);
    await rescheduleBooking(w.db, w.s.biz.id, b.id, { startsAt: at('2027-01-05T12:00:00Z'), staffId: w.s.james.id, actor: 'ai', callId: call.id, now });
    await processOutbox(w.db, now);
    expect(await brief(w)).toEqual(['client.moved email queued', 'client.moved sms queued', 'staff.gone email Sarah queued', 'staff.gone sms Sarah queued']);
  });

  it('a cancellation by hand tells the client and the staff member', async () => {
    const w = await setup();
    const b = await book(w);
    await processOutbox(w.db, now);
    await clear(w.db);
    await cancelBooking(w.db, w.s.biz.id, b.id, { actor: 'owner', now });
    await processOutbox(w.db, now);
    expect(await brief(w)).toEqual([
      'client.cancelled email queued', 'client.cancelled sms queued', 'staff.cancelled email Sarah queued', 'staff.cancelled sms Sarah queued',
    ]);
  });

  it('a call tells the owner, and the staff whose bookings it changed', async () => {
    const w = await setup();
    const sarahs = await addBooking(w.db, w.s, at('2027-01-05T10:00:00Z'));
    const james = await addBooking(w.db, w.s, at('2027-01-05T10:00:00Z'), { staffId: w.s.james.id });
    const call = await summarised(w, [{ kind: 'booked', bookingId: sarahs.id }, { kind: 'cancelled', bookingId: james.id }]);
    await processOutbox(w.db, now);
    expect(await brief(w)).toEqual([
      'owner.call email queued', 'owner.call sms queued', 'staff.sheet email Sarah queued', 'staff.sheet sms James queued', 'staff.sheet sms Sarah queued',
    ]);
    const rows = await all(w.db);
    expect(rows.every((m) => m.callId === call.id)).toBe(true);
    expect(rows.find((m) => m.kind === 'owner.call')!.bookingId).toBe(sarahs.id);
    expect(rows.find((m) => m.staffId === w.s.james.id)!.data).toEqual({
      bookings: [{ id: james.id, startsAt: '2027-01-05T10:00:00.000Z', status: 'booked', newToThem: false }], hold: { startsAt: '2027-01-05T10:00:00.000Z' },
    });
  });

  it('a call with no booking tells only the owner, by the ways they switched on', async () => {
    const w = await setup();
    await w.db.update(businesses).set({ notificationPrefs: { sms: false, email: true, weeklyReport: true } }).where(eq(businesses.id, w.s.biz.id));
    await summarised(w, []);
    await processOutbox(w.db, now);
    expect(await brief(w)).toEqual(['owner.call email queued']);
  });

  it('runs twice, or twice at once, without repeating anything', async () => {
    const w = await setup();
    await book(w);
    await Promise.all([processOutbox(w.db, now), processOutbox(w.db, now)]);
    await processOutbox(w.db, now);
    expect(await all(w.db)).toHaveLength(4);
    await w.db.update(outbox).set({ processedAt: null });
    await processOutbox(w.db, now);
    expect(await all(w.db)).toHaveLength(4);
  });

  it('a client who cannot be reached is recorded, with the reason', async () => {
    const w = await setup();
    await w.db.update(clients).set({ phone: '+441632960555', email: null }).where(eq(clients.id, w.s.emma.id));
    await book(w);
    await processOutbox(w.db, now);
    const mine = (await all(w.db)).filter((m) => m.audience === 'client').map((m) => [m.channel, m.status, m.error]).sort();
    expect(mine).toEqual([['email', 'skipped', 'No email address'], ['sms', 'skipped', 'No mobile number']]);
  });

  it('half-finished settings: nobody to tell is not an error, and clients still hear', async () => {
    const w = await setup();
    await w.db.update(businesses).set({ notifyMobile: null, notifyEmail: null }).where(eq(businesses.id, w.s.biz.id));
    await w.db.update(staff).set({ active: false }).where(eq(staff.id, w.s.sarah.id));
    const b = await addBooking(w.db, w.s, at('2027-01-05T10:00:00Z'));
    await w.db.insert(outbox).values({ businessId: w.s.biz.id, kind: 'booking.created', payload: { bookingId: b.id, callId: null, actor: 'owner', startsAt: b.startsAt.toISOString(), staffId: b.staffId } });
    await summarised(w, [{ kind: 'booked', bookingId: b.id }]);
    expect(await processOutbox(w.db, now)).toBe(2);
    expect(await brief(w)).toEqual(['client.booked email queued', 'client.booked sms queued']);
  });

  it('holds owner and staff texts overnight, but not emails, clients, or anything urgent', async () => {
    const w = await setup();
    const night = at('2027-01-04T23:00:00Z');
    const b = await addBooking(w.db, w.s, at('2027-01-07T10:00:00Z'));
    await summarised(w, [{ kind: 'booked', bookingId: b.id }]);
    await w.db.insert(outbox).values({ businessId: w.s.biz.id, kind: 'booking.created', payload: { bookingId: b.id, callId: null, actor: 'owner', startsAt: b.startsAt.toISOString(), staffId: b.staffId } });
    await processOutbox(w.db, night);
    for (const m of await all(w.db)) {
      expect([m.kind, m.channel, m.dueAt]).toEqual([m.kind, m.channel, m.channel === 'sms' && m.audience !== 'client' ? at('2027-01-05T07:00:00Z') : night]);
    }
    await clear(w.db);
    await summarised(w, [], { urgency: 'urgent' });
    await processOutbox(w.db, night);
    expect((await all(w.db)).map((m) => m.dueAt)).toEqual([night, night]);
  });

  it('one bad event does not stop the next', async () => {
    const w = await setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await w.db.insert(outbox).values([
      { businessId: w.s.biz.id, kind: 'booking.created', payload: { bookingId: crypto.randomUUID(), callId: null }, createdAt: at('2027-01-01T00:00:00Z') },
      { businessId: w.s.biz.id, kind: 'booking.created', payload: { bookingId: 'not-an-id' }, createdAt: at('2027-01-01T00:00:01Z') },
    ]);
    await book(w);
    await processOutbox(w.db, now);
    expect(await all(w.db)).toHaveLength(4);
    const left = (await w.db.select().from(outbox)).filter((o) => !o.processedAt);
    expect(left.map((o) => o.payload.bookingId)).toEqual(['not-an-id']); // kept, to be tried again
  });

  it('never crosses businesses', async () => {
    const a = await setup('a');
    const b = await setup('b', a.db);
    await book(a);
    // An event naming another business's booking finds nothing.
    const theirs = await addBooking(b.db, b.s, at('2027-01-05T10:00:00Z'));
    await a.db.insert(outbox).values({ businessId: a.s.biz.id, kind: 'booking.created', payload: { bookingId: theirs.id, callId: null, startsAt: theirs.startsAt.toISOString(), staffId: theirs.staffId } });
    await processOutbox(a.db, now);
    const rows = await all(a.db);
    expect(rows).toHaveLength(4);
    expect(rows.every((m) => m.businessId === a.s.biz.id && m.staffId !== b.s.sarah.id)).toBe(true);
  });
});

describe('what staff need to know in time', () => {
  it('a job that was about to start and has moved away is announced at once, even at night', async () => {
    const w = await setup();
    const night = at('2027-01-04T22:00:00Z');
    const b = await addBooking(w.db, w.s, at('2027-01-05T09:00:00Z'));
    await rescheduleBooking(w.db, w.s.biz.id, b.id, { startsAt: at('2027-01-13T10:00:00Z'), staffId: w.s.james.id, actor: 'owner', now: night });
    await processOutbox(w.db, night);
    const due = async (kind: string) => (await all(w.db)).find((m) => m.kind === kind && m.channel === 'sms')!.dueAt;
    expect(await due('staff.gone')).toEqual(night);
  });

  it('the same when the client moves it by phone', async () => {
    const w = await setup();
    const night = at('2027-01-04T22:00:00Z');
    const b = await addBooking(w.db, w.s, at('2027-01-05T09:00:00Z'));
    const call = await summarised(w, [{ kind: 'rescheduled', bookingId: b.id }]);
    await rescheduleBooking(w.db, w.s.biz.id, b.id, { startsAt: at('2027-01-13T10:00:00Z'), staffId: w.s.sarah.id, actor: 'owner', callId: call.id, now: night });
    await processOutbox(w.db, night);
    const texts = (await all(w.db)).filter((m) => m.channel === 'sms' && ['owner.call', 'staff.sheet'].includes(m.kind));
    expect(texts.map((m) => m.dueAt)).toEqual([night, night]);
  });
});
