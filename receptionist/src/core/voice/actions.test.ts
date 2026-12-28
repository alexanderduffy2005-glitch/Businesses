import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { seedSalon, addBooking } from '@/test/fixtures';
import { bookings, businesses, calls, clients, inboxItems } from '@/db/schema';
import { startCall } from './call-lifecycle';
import { runAction, type ActionContext } from './actions';

const NUMBER = '+441632960001';
const now = new Date('2027-01-04T08:00:00Z'); // Monday 08:00 UK

async function setup(from: string | null = '+447700900999') {
  const db = await createTestDb();
  const s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: NUMBER }).where(eq(businesses.id, s.biz.id));
  const other = await seedSalon(db, 'other');
  const active = (await startCall(db, { providerCallId: 'v1', toNumber: NUMBER, fromNumber: from, startedAt: now }))!;
  const ctx: ActionContext = { db, active, callerNumber: from, now };
  return { db, s, other, ctx };
}
const callRow = async (ctx: ActionContext) => (await ctx.db.select().from(calls).where(eq(calls.id, ctx.active.call.id)))[0];

describe('call actions', () => {
  it('finds up to three free times on a UK day', async () => {
    const { s, ctx } = await setup();
    const r = await runAction(ctx, 'find_times', { serviceId: s.cut.id, date: '2027-01-05' });
    expect(r.ok).toBe(true);
    const slots = (r as { data: { staffId: string; startsAt: string; spoken: string }[] }).data;
    expect(slots).toHaveLength(3);
    expect(slots.every((x) => x.staffId === s.sarah.id)).toBe(true);
    expect(slots[0].spoken).toContain('with Sarah');
  });

  it('books, links the booking to the call and records the action', async () => {
    const { db, s, ctx } = await setup();
    const r = await runAction(ctx, 'book', { serviceId: s.cut.id, staffId: s.sarah.id, startsAt: '2027-01-05T10:00:00.000Z', name: 'Priya Patel' });
    expect(r.ok).toBe(true);
    const [b] = await db.select().from(bookings).where(eq(bookings.callId, ctx.active.call.id));
    expect(b.source).toBe('ai');
    expect((await callRow(ctx)).actions).toEqual([{ kind: 'booked', bookingId: b.id }]);
  });

  it('links a first-time caller to the call once they book or leave a message', async () => {
    const { db, s, ctx } = await setup();
    expect((await callRow(ctx)).clientId).toBeNull();
    await runAction(ctx, 'book', { serviceId: s.cut.id, staffId: s.sarah.id, startsAt: '2027-01-05T10:00:00.000Z', name: 'Priya Patel' });
    const [b] = await db.select().from(bookings).where(eq(bookings.callId, ctx.active.call.id));
    expect((await callRow(ctx)).clientId).toBe(b.clientId);

    const w = await setup('+447700900888');
    await runAction(w.ctx, 'take_message', { name: 'Ali', message: 'Call me' });
    const [item] = await w.db.select().from(inboxItems);
    expect(item.clientId).toBeTruthy();
    expect((await callRow(w.ctx)).clientId).toBe(item.clientId);
  });

  it('tells the agent when the time has just gone', async () => {
    const { s, ctx } = await setup();
    await addBooking(ctx.db, s, new Date('2027-01-05T10:00:00Z'), { source: 'owner' });
    const r = await runAction(ctx, 'book', { serviceId: s.cut.id, staffId: s.sarah.id, startsAt: '2027-01-05T10:00:00.000Z', name: 'Priya' });
    expect(r).toEqual({ ok: false, error: 'That time has just been taken. Use find_times again and offer other times.' });
  });

  it('cannot book another business’s service', async () => {
    const { db, other, s, ctx } = await setup();
    const r = await runAction(ctx, 'book', { serviceId: other.cut.id, staffId: s.sarah.id, startsAt: '2027-01-05T10:00:00.000Z', name: 'Priya' });
    expect(r.ok).toBe(false);
    expect(await db.select().from(bookings)).toHaveLength(0);
  });

  it('asks for required answers before booking and stores them', async () => {
    const { db, s, ctx } = await setup();
    await db.update(businesses).set({ callerQuestions: [{ id: 'q', label: 'Postcode', question: 'Postcode?', required: true, serviceIds: null }] }).where(eq(businesses.id, s.biz.id));
    const args = { serviceId: s.cut.id, staffId: s.sarah.id, startsAt: '2027-01-05T10:00:00.000Z', name: 'Priya' };
    expect(await runAction(ctx, 'book', args)).toEqual({ ok: false, error: 'Missing: Postcode' });
    expect((await runAction(ctx, 'book', { ...args, answers: { Postcode: 'SW4 7QR' } })).ok).toBe(true);
    const [b] = await db.select().from(bookings);
    expect(b.callerAnswers).toEqual({ Postcode: 'SW4 7QR' });
  });

  it('will not let a caller cancel someone else’s booking', async () => {
    const { db, s, ctx } = await setup('+447700900999');
    const emmas = await addBooking(db, s, new Date('2027-01-08T10:00:00Z'));
    const r = await runAction(ctx, 'cancel_booking', { bookingId: emmas.id });
    expect(r).toEqual({ ok: false, error: 'I could not find that.' });
    expect((await db.select().from(bookings))[0].status).toBe('booked');
  });

  it('finds and moves the caller’s own booking, but refuses a late cancellation', async () => {
    const { db, s, ctx } = await setup('07700 900123'); // Emma
    const soon = await addBooking(db, s, new Date('2027-01-04T15:00:00Z'));
    const mine = await runAction(ctx, 'find_my_bookings', {});
    expect((mine as { data: { bookingId: string }[] }).data.map((x) => x.bookingId)).toEqual([soon.id]);
    expect(await runAction(ctx, 'cancel_booking', { bookingId: soon.id }))
      .toEqual({ ok: false, error: 'It is too late to cancel this booking online. Offer to take a message for the owner.' });
    expect((await runAction(ctx, 'move_booking', { bookingId: soon.id, startsAt: '2027-01-06T10:00:00.000Z' })).ok).toBe(true);
    expect((await callRow(ctx)).actions).toEqual([{ kind: 'rescheduled', bookingId: soon.id }]);
  });

  it('finds a booking by name and date when calling from another phone', async () => {
    const { db, s, ctx } = await setup('+447700900999');
    const b = await addBooking(db, s, new Date('2027-01-08T10:00:00Z'));
    const r = await runAction(ctx, 'find_my_bookings', { name: 'emma clarke', date: '2027-01-08' });
    expect((r as { data: { bookingId: string }[] }).data.map((x) => x.bookingId)).toEqual([b.id]);
    // The caller is not verified by phone, so nothing about what the booking is for (it may be medical).
    const said = JSON.stringify(r);
    expect(said).not.toContain('Cut & colour');
    expect(said).not.toContain('Sarah');
    expect(said).toContain('10:00');
  });

  it('takes a message linked to the call', async () => {
    const { db, ctx } = await setup();
    const r = await runAction(ctx, 'take_message', { name: 'Tom', message: 'Please call about the invoice' });
    expect(r.ok).toBe(true);
    const [item] = await db.select().from(inboxItems);
    expect(item).toMatchObject({ kind: 'message', callId: ctx.active.call.id, body: 'Please call about the invoice' });
    expect((await callRow(ctx)).actions).toEqual([{ kind: 'message', inboxItemId: item.id }]);
  });

  it('answers bad input with an error instead of throwing', async () => {
    const { ctx } = await setup();
    expect((await runAction(ctx, 'teleport', {})).ok).toBe(false);
    expect((await runAction(ctx, 'book', 'not json')).ok).toBe(false);
    expect((await runAction(ctx, 'find_times', { serviceId: 'x', date: 'tomorrow' })).ok).toBe(false);
  });
});

describe('email addresses given by callers', () => {
  const book = (w: Awaited<ReturnType<typeof setup>>) => runAction(w.ctx, 'book', {
    serviceId: w.s.cut.id, staffId: w.s.sarah.id, startsAt: '2027-01-05T10:00:00.000Z', name: 'Emma', phone: '07700 900123', email: 'someone@example.com',
  });
  const emma = async (w: Awaited<ReturnType<typeof setup>>) => (await w.db.select().from(clients).where(eq(clients.id, w.s.emma.id)))[0].email;

  it('are saved for an existing client only when they ring from their own number', async () => {
    const stranger = await setup('+447700900999');
    expect((await book(stranger)).ok).toBe(true);
    expect(await emma(stranger)).toBeNull();
    const withheld = await setup(null);
    expect((await book(withheld)).ok).toBe(true);
    expect(await emma(withheld)).toBeNull();
    const herself = await setup('+447700900123');
    expect((await book(herself)).ok).toBe(true);
    expect(await emma(herself)).toBe('someone@example.com');
  });
});
