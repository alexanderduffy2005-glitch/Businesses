import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { bookings, businesses, callbacks, calls, clients, inboxItems, messages, outbox, staff, type JobSheet } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { findText } from '@/test/find-text';
import { addBooking, addCall, seedSalon } from '@/test/fixtures';
import type { SessionUser } from '../access';
import { usedSeconds } from '../billing/usage';
import { getCalendar } from '../calendar';
import { findOrCreateClient, searchClients } from '../clients';
import { ForbiddenError, NotFoundError } from '../errors';
import { processOutbox } from '../notify/queue';
import { weeklyReport } from '../notify/report';
import { sendDue } from '../notify/send';
import { testSenders } from '../notify/senders';
import { endCall, startCall } from '../voice/call-lifecycle';
import { summariseCall, type JobSheetWriter } from '../voice/job-sheet';
import { getBooking } from '../tenant';
import { LocalRecordingStore, copyRecording } from '../voice/recordings';
import { eraseCaller, eraseClient, sameName } from './erase';

const LINE = '+441632960001', EMMA = '+447700900123', FRIEND = '+447700900888';
const NOW = new Date('2027-01-20T10:00:00Z');
const at = (t: string) => new Date(`${t}:00Z`);
const founder: SessionUser = { id: 'f', role: 'founder', businessId: null };
const sheet: JobSheet = { headline: 'Emma Clarke wants a shade lighter', wants: 'Has a sore scalp', todo: ['Ring Emma'], where: '4 Oak Lane', when: null, details: [], promised: [], urgency: 'normal' };
const said = (text: string) => ({ transcript: [{ speaker: 'caller' as const, text }], jobSheet: sheet, summary: sheet.headline, summaryStatus: 'done' as const, toolResults: { t1: { say: 'Booked for Emma' } } });

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>, dir: string, store: LocalRecordingStore, owner: SessionUser;
beforeEach(async () => {
  db = await createTestDb();
  s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: LINE, notifyMobile: '+447700900001', notifyEmail: 'owner@salon.test' }).where(eq(businesses.id, s.biz.id));
  await db.update(clients).set({ email: 'emma@example.com', address: '4 Oak Lane, SW1A 1AA', notes: 'Sore scalp' }).where(eq(clients.id, s.emma.id));
  dir = await mkdtemp(path.join(os.tmpdir(), 'rec-'));
  store = new LocalRecordingStore(dir);
  owner = { id: 'o', role: 'owner', businessId: s.biz.id };
});
afterEach(async () => { await rm(dir, { recursive: true }); vi.restoreAllMocks(); });

const files = async () => (await readdir(dir)).filter((f) => f.endsWith('.mp3'));
const record = async (callId: string) => { await store.put(`${callId}.mp3`, new Uint8Array([1])); await db.update(calls).set({ recordingPath: `${callId}.mp3` }).where(eq(calls.id, callId)); };
const erase = (typed = 'Emma Clarke') => eraseClient(db, store, owner, s.biz.id, s.emma.id, typed, NOW);
const TRACES = ['Emma', '7700900123', 'emma@example.com', 'Oak Lane', 'scalp'];
const traces = async () => (await Promise.all(TRACES.map((t) => findText(db, t)))).flat();

/** Emma's history: a call that booked her, a friend's call that moved the booking, and messages about both. */
async function history() {
  const call = await addCall(db, s.biz.id, s.emma.id, { ...said('It is Emma, my scalp is sore'), startedAt: at('2027-01-05T10:00'), providerCallId: 'v-1' });
  const booking = await addBooking(db, s, at('2027-01-12T10:00'), { callId: call.id, clientNotes: 'Sore scalp', callerAnswers: { Allergies: 'Scalp' }, ownerNotes: 'Emma is lovely' });
  await db.update(calls).set({ actions: [{ kind: 'booked', bookingId: booking.id }] }).where(eq(calls.id, call.id));
  const friend = await addCall(db, s.biz.id, null, { ...said('Can you move Emma Clarke'), fromNumber: FRIEND, startedAt: at('2027-01-06T10:00'), actions: [{ kind: 'rescheduled', bookingId: booking.id }] });
  for (const c of [call, friend]) await record(c.id);
  await db.insert(inboxItems).values({ businessId: s.biz.id, callId: call.id, clientId: s.emma.id, kind: 'message', body: 'Emma asked about parking', data: { name: 'Emma' } });
  await db.insert(callbacks).values({ businessId: s.biz.id, callId: call.id, clientId: s.emma.id, phone: EMMA, dueAt: NOW, status: 'done' });
  await db.insert(outbox).values([
    { businessId: s.biz.id, kind: 'booking.created', payload: { bookingId: booking.id, callId: call.id }, createdAt: at('2027-01-05T10:00') },
    { businessId: s.biz.id, kind: 'call.summarised', payload: { callId: friend.id }, createdAt: at('2027-01-06T10:00') },
  ]);
  await processOutbox(db, at('2027-01-06T10:05'));
  await sendDue(db, testSenders(), at('2027-01-06T10:06'), 'https://app.test');
  return { call, booking, friend };
}

describe('deleting a client', () => {
  it('leaves no trace of the person anywhere', async () => {
    const { booking } = await history();
    expect(await db.select().from(messages).where(eq(messages.status, 'sent'))).not.toHaveLength(0);
    expect((await traces()).length).toBeGreaterThan(10);
    const month = { startsOn: '2027-01-01', endsOn: '2027-02-01' };
    const before = [await usedSeconds(db, s.biz.id, month), await weeklyReport(db, s.biz.id, '2027-01-04')];
    await erase();
    expect(await traces()).toEqual([]);
    expect(await files()).toEqual([]);
    const cal = await getCalendar(db, s.biz.id, { date: '2027-01-12', view: 'day' });
    expect(JSON.stringify(cal)).toContain('Deleted client');
    expect((await db.select().from(bookings).where(eq(bookings.id, booking.id)))[0]).toMatchObject({ clientNotes: null, ownerNotes: null, callerAnswers: {}, startsAt: at('2027-01-12T10:00') });
    expect([await usedSeconds(db, s.biz.id, month), { ...(await weeklyReport(db, s.biz.id, '2027-01-04')), openMessages: 1 }]).toEqual(before);
  });

  it('does not touch anyone else', async () => {
    await history();
    const other = await seedSalon(db, 'other');
    const theirs = await addCall(db, other.biz.id, other.emma.id, said('Emma here'));
    await record(theirs.id);
    const [bob] = await db.insert(clients).values({ businessId: s.biz.id, name: 'Bob', phone: FRIEND }).returning();
    const bobs = await addCall(db, s.biz.id, bob.id, { ...said('Bob here'), jobSheet: null, summary: 'Bob', fromNumber: FRIEND });
    await record(bobs.id);
    const rows = async () => [
      await db.select().from(calls).where(eq(calls.businessId, other.biz.id)), await db.select().from(clients).where(eq(clients.businessId, other.biz.id)),
      await db.select().from(calls).where(eq(calls.id, bobs.id)), await db.select().from(clients).where(eq(clients.id, bob.id)),
    ];
    const before = await rows();
    await erase();
    expect(await rows()).toEqual(before);
    expect((await files()).sort()).toEqual([`${theirs.id}.mp3`, `${bobs.id}.mp3`].sort());
  });

  it("keeps the messages of a friend who changed both their bookings in one call", async () => {
    const [bob] = await db.insert(clients).values({ businessId: s.biz.id, name: 'Bob', phone: FRIEND }).returning();
    const hers = await addBooking(db, s, at('2027-01-12T10:00'));
    const his = await addBooking(db, s, at('2027-01-25T10:00'), { clientId: bob.id });
    const c = await addCall(db, s.biz.id, bob.id, { ...said('Me and Emma'), fromNumber: FRIEND, actions: [{ kind: 'booked', bookingId: his.id }, { kind: 'booked', bookingId: hers.id }] });
    await db.insert(messages).values({ businessId: s.biz.id, key: 'k', groupKey: 'g', audience: 'client', channel: 'sms', kind: 'client.booked', bookingId: his.id, callId: c.id, dueAt: NOW });
    await erase();
    expect(await db.select().from(messages)).toHaveLength(1);
    expect(await traces()).toEqual([]);
  });

  it('is refused while a booking is coming up, or while they are on the phone', async () => {
    const b = await addBooking(db, s, at('2027-02-02T10:00'));
    await expect(erase()).rejects.toThrow('Cancel their booking on Tue 2 Feb 10:00 first');
    await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, b.id));
    const c = await addCall(db, s.biz.id, null, { status: 'in_progress', outcome: null });
    await expect(erase()).rejects.toThrow('They are on the phone now. Try again when the call has ended.');
    await db.update(calls).set({ status: 'ended' }).where(eq(calls.id, c.id));
    await erase();
    expect(await traces()).toEqual([]);
  });

  describe('waits until people know a booking still to come is cancelled', () => {
    const cancel = async () => {
      await db.update(staff).set({ mobile: '+447700900002', sendJobSheets: true }).where(eq(staff.id, s.sarah.id));
      const b = await addBooking(db, s, at('2027-02-02T10:00'));
      await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, b.id));
      return b;
    };
    const run = async (when: Date) => { await processOutbox(db, when); return sendDue(db, testSenders(), when, 'https://app.test'); };

    it('cancelled by the owner', async () => {
      const b = await cancel();
      await db.insert(outbox).values({ businessId: s.biz.id, kind: 'booking.cancelled', payload: { bookingId: b.id } });
      await expect(erase()).rejects.toThrow("We're still telling people that their booking is cancelled. Try again in a few minutes.");
      await processOutbox(db, NOW);
      await expect(erase()).rejects.toThrow('Try again in a few minutes.');
      expect((await run(NOW)).sent).toBe(3);
      await erase();
      expect(await traces()).toEqual([]);
    });

    it('says when, if a text to staff is waiting for the morning', async () => {
      const b = await cancel(), night = at('2027-01-20T23:00');
      await db.insert(outbox).values({ businessId: s.biz.id, kind: 'booking.cancelled', payload: { bookingId: b.id } });
      await run(night);
      await expect(eraseClient(db, store, owner, s.biz.id, s.emma.id, 'Emma Clarke', night)).rejects.toThrow('Try again after Thu 21 Jan 07:00.');
    });

    it('cancelled by phone: staff hear about it in the job sheet', async () => {
      const b = await cancel();
      const c = await addCall(db, s.biz.id, s.emma.id, { ...said('Cancel please'), summaryStatus: 'pending', actions: [{ kind: 'cancelled', bookingId: b.id }] });
      await expect(erase()).rejects.toThrow('Try again in a few minutes.');
      await db.update(calls).set({ summaryStatus: 'done' }).where(eq(calls.id, c.id));
      await db.insert(outbox).values({ businessId: s.biz.id, kind: 'call.summarised', payload: { callId: c.id } });
      await expect(erase()).rejects.toThrow('Try again in a few minutes.');
      await run(NOW);
      await erase();
      expect(await traces()).toEqual([]);
    });
  });

  it("a friend's call that only asked about their booking goes too", async () => {
    const b = await addBooking(db, s, at('2027-01-12T10:00'));
    const [bob] = await db.insert(clients).values({ businessId: s.biz.id, name: 'Bob', phone: FRIEND }).returning();
    await addCall(db, s.biz.id, bob.id, { ...said('Emma Clarke has a sore scalp'), fromNumber: FRIEND, toolResults: { t1: { ok: true, data: [{ bookingId: b.id }] } } });
    await erase();
    expect(await traces()).toEqual([]);
  });

  it("does not lose a friend's own request made on the same call", async () => {
    const b = await addBooking(db, s, at('2027-01-12T10:00'));
    const [bob] = await db.insert(clients).values({ businessId: s.biz.id, name: 'Bob', phone: FRIEND }).returning();
    const c = await addCall(db, s.biz.id, bob.id, { ...said('Me and Emma'), fromNumber: FRIEND, actions: [{ kind: 'rescheduled', bookingId: b.id }] });
    await db.insert(inboxItems).values({ businessId: s.biz.id, callId: c.id, clientId: bob.id, kind: 'callback', body: 'Ring Bob about his own booking', data: {} });
    await expect(erase()).rejects.toThrow('Bob asked for something on a call that was also about this client. Deal with it in the inbox first.');
    await db.update(inboxItems).set({ doneAt: NOW });
    await erase();
    expect(await traces()).toEqual([]);
  });

  it('needs the name typed, but not exactly', async () => {
    expect(sameName(' emma  o’neill ', "Emma O'Neill")).toBe(true);
    expect(sameName('Emma', "Emma O'Neill")).toBe(false);
    expect(sameName('', '')).toBe(false);
    await expect(erase('Emma')).rejects.toThrow("Type the client's name to confirm");
    expect(await db.select().from(clients).where(eq(clients.id, s.emma.id))).toHaveLength(1);
  });

  it('staff cannot, and an owner cannot reach another business', async () => {
    await expect(eraseClient(db, store, { id: 's', role: 'staff', businessId: s.biz.id }, s.biz.id, s.emma.id, 'Emma Clarke', NOW)).rejects.toBeInstanceOf(ForbiddenError);
    const other = await seedSalon(db, 'other');
    await expect(eraseClient(db, store, owner, other.biz.id, other.emma.id, 'Emma Clarke', NOW)).rejects.toBeInstanceOf(NotFoundError);
    await expect(eraseClient(db, store, owner, s.biz.id, other.emma.id, 'Emma Clarke', NOW)).rejects.toBeInstanceOf(NotFoundError);
    await expect(eraseClient(db, store, founder, s.biz.id, 'nonsense', 'x', NOW)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('can be finished if it stops half way', async () => {
    await history();
    vi.spyOn(store, 'delete').mockRejectedValueOnce(new Error('disk'));
    await expect(erase()).rejects.toThrow('disk');
    expect(await searchClients(db, s.biz.id, 'Emma')).toHaveLength(1);
    await erase();
    expect(await traces()).toEqual([]);
    expect(await files()).toEqual([]);
  });

  it('two clients deleted share one "Deleted client", which search never shows and nobody can delete', async () => {
    await addBooking(db, s, at('2027-01-12T10:00'));
    const [bob] = await db.insert(clients).values({ businessId: s.biz.id, name: 'Bob', phone: FRIEND }).returning();
    await addBooking(db, s, at('2027-01-12T12:00'), { clientId: bob.id });
    await erase();
    await eraseClient(db, store, owner, s.biz.id, bob.id, 'bob', NOW);
    const all = await db.select().from(clients).where(eq(clients.businessId, s.biz.id));
    expect(all).toMatchObject([{ name: 'Deleted client' }]);
    expect(await searchClients(db, s.biz.id, '')).toEqual([]);
    const [one] = await db.select().from(bookings);
    expect(await getBooking(db, s.biz.id, one.id, NOW)).toMatchObject({ previousVisits: 0, lastVisit: null });
    await expect(eraseClient(db, store, owner, s.biz.id, all[0].id, 'Deleted client', NOW)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('ringing again afterwards starts a fresh record', async () => {
    await history();
    await erase();
    const again = await findOrCreateClient(db, s.biz.id, { phone: EMMA, name: 'Emma Clarke' });
    expect(again).toMatchObject({ email: null, address: null, notes: null });
    expect(again.id).not.toBe(s.emma.id);
  });
});

describe('nothing that finishes late brings them back', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
  const start = { providerCallId: 'late', toNumber: LINE, fromNumber: EMMA, startedAt: at('2027-01-20T09:00') };
  const report = { ...start, endedAt: at('2027-01-20T09:02'), endedReason: 'customer-ended-call', transcript: [{ speaker: 'caller' as const, text: 'Emma, sore scalp' }], recordingUrl: 'https://rec.test/1', phoneCompanyCallId: null, costMicros: null };
  const ended = async () => (await endCall(db, report))!.call;

  it.each([['finishes', async () => sheet], ['fails', async () => { throw new Error('model down'); }]] as const)('a job sheet that %s', async (_, result) => {
    const call = await ended();
    const writer: JobSheetWriter = { write: async () => { await erase(); return result(); } };
    await summariseCall(db, call.id, writer);
    expect(await traces()).toEqual([]);
    expect(await summariseCall(db, call.id, { write: async () => sheet })).toBe('skipped');
    expect((await db.select().from(calls))[0].summaryStatus).toBe('none');
  });

  it('a recording still downloading', async () => {
    const call = await ended();
    await copyRecording(db, call.id, 'https://rec.test/1', store, (async () => { await erase(); return new Response(new Uint8Array([1])); }) as typeof fetch);
    expect(await files()).toEqual([]);
    expect((await db.select().from(calls))[0]).toMatchObject({ recordingPath: null, recordingUrl: null });
  });

  it('a late report on a call that never had one', async () => {
    const { call } = (await startCall(db, start))!;
    await db.update(calls).set({ status: 'ended', endedReason: 'no-report', outcome: 'abandoned' }).where(eq(calls.id, call.id));
    await erase();
    expect((await endCall(db, report))?.firstEnd).toBe(false);
    expect(await traces()).toEqual([]);
  });

  it('a waiting message or an event not dealt with yet', async () => {
    const { booking } = await history();
    await db.insert(outbox).values({ businessId: s.biz.id, kind: 'booking.cancelled', payload: { bookingId: booking.id } });
    await db.insert(messages).values({ businessId: s.biz.id, key: 'k', groupKey: 'g', audience: 'client', channel: 'sms', kind: 'client.reminder', bookingId: booking.id, dueAt: NOW });
    await erase();
    expect(await db.select().from(outbox).where(isNull(outbox.processedAt))).toHaveLength(0);
    expect(await processOutbox(db, NOW)).toBe(0);
    expect(await sendDue(db, testSenders(), NOW, 'https://app.test')).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(await traces()).toEqual([]);
  });
});

describe('deleting a caller who never became a client', () => {
  const UNKNOWN = '+447700900777';
  const caller = async (fromNumber: string) => { const c = await addCall(db, s.biz.id, null, { ...said('My scalp'), fromNumber }); await record(c.id); return c; };
  const go = (callId: string, typed = 'Delete ') => eraseCaller(db, store, owner, s.biz.id, callId, typed, NOW);

  it('removes all their calls', async () => {
    const [a, , w] = [await caller(UNKNOWN), await caller(UNKNOWN), await caller('withheld')];
    await db.insert(inboxItems).values({ businessId: s.biz.id, callId: a.id, kind: 'lead', body: 'Wants a quote', data: {} });
    await go(a.id);
    expect(await findText(db, '7700900777')).toEqual([]);
    expect(await db.select().from(inboxItems)).toHaveLength(0);
    expect(await files()).toEqual([`${w.id}.mp3`]);
  });

  it('removes a call where they booked for someone else, but not that person or their booking', async () => {
    const first = await caller(UNKNOWN);
    const booked = await addCall(db, s.biz.id, s.emma.id, { ...said('Booking for Emma'), fromNumber: UNKNOWN });
    await record(booked.id);
    const b = await addBooking(db, s, at('2027-02-02T10:00'), { callId: booked.id });
    await go(first.id);
    expect(await findText(db, '7700900777')).toEqual([]);
    expect(await findText(db, 'Booking for Emma')).toEqual([]);
    expect(await files()).toEqual([]);
    expect((await db.select().from(bookings).where(eq(bookings.id, b.id)))[0]).toMatchObject({ status: 'booked', clientId: s.emma.id });
  });

  it('with a withheld number, removes only that call', async () => {
    const [a, b] = [await caller('withheld'), await caller('withheld')];
    await go(a.id);
    expect(await files()).toEqual([`${b.id}.mp3`]);
    expect(await db.select().from(calls).where(and(eq(calls.fromNumber, 'withheld')))).toHaveLength(1);
  });

  it('is only for people who are not clients, and has to be confirmed', async () => {
    const c = await caller(UNKNOWN);
    await expect(go(c.id, 'yes')).rejects.toThrow('Type delete to confirm');
    const hers = await caller(EMMA); // rang before she became a client
    await expect(go(hers.id)).rejects.toThrow('This caller is a client now. Delete them from their client page.');
    await expect(eraseCaller(db, store, { id: 's', role: 'staff', businessId: s.biz.id }, s.biz.id, c.id, 'delete', NOW)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(go(crypto.randomUUID())).rejects.toBeInstanceOf(NotFoundError);
  });
});
