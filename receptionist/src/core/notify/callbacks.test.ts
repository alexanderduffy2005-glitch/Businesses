import { describe, it, expect, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { breakRow, createTestDb } from '@/test/db';
import { seedSalon, addCall } from '@/test/fixtures';
import { approvedContacts, businesses, callbacks, calls, company, inboxItems, openingHours, outbox, type JobSheet } from '@/db/schema';
import type { Db } from '@/db/client';
import { startCall, endCall } from '../voice/call-lifecycle';
import { BasicJobSheetWriter, summariseCall } from '../voice/job-sheet';
import { queueCallback, startCallbacks } from './callbacks';
import { processOutbox } from './queue';
import type { DialRequest, Dialler } from './types';

const LINE = '+441632960001', CALLER = '+447700900999';
const at = (s: string) => new Date(s);
const plus = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000);
const MON10 = at('2027-01-04T10:00:00Z');
const OPTS = { baseUrl: 'https://app.test', secret: 'x', model: 'm' };
const sheet: JobSheet = { headline: 'Secret reason for calling', wants: 'Secret reason', todo: [], where: null, when: null, details: [], promised: [], urgency: 'normal', resolved: false };

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>;
beforeEach(async () => {
  db = await createTestDb();
  s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: LINE }).where(eq(businesses.id, s.biz.id));
  await db.insert(company).values({ id: 1, callBacksAgreedOn: '2027-01-01' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

class FakeDialler implements Dialler {
  name = 'fake';
  dialled: DialRequest[] = [];
  constructor(private result: Awaited<ReturnType<Dialler['dial']>> | 'throw' = { ok: true, providerCallId: null }) {}
  async dial(r: DialRequest) { this.dialled.push(r); if (this.result === 'throw') throw new Error('lost'); return this.result; }
}
/** A two-minute call that ended with the caller hanging up. */
const hangUp = (startedAt: Date, over: Partial<typeof calls.$inferInsert> = {}, biz = s.biz.id) => addCall(db, biz, null, {
  startedAt, durationSeconds: 120, fromNumber: CALLER, toNumber: LINE, outcome: 'abandoned', endedReason: 'customer-ended-call', jobSheet: sheet, summaryStatus: 'done', ...over,
});
const queueFor = async (startedAt: Date, over: Partial<typeof calls.$inferInsert> = {}, biz = s.biz.id) => {
  const call = await hangUp(startedAt, over, biz);
  return queueCallback(db, call, plus(startedAt, 3));
};
const rows = () => db.select().from(callbacks).orderBy(callbacks.createdAt);
const start = (d: Dialler, now: Date) => startCallbacks(db, d, now, OPTS);

describe('who is rung back, and when', () => {
  it('five minutes after the hang-up when open', async () => {
    expect(await queueFor(MON10)).toMatchObject({ phone: CALLER, dueAt: at('2027-01-04T10:07:00Z'), status: 'queued' });
  });

  it('at the next opening when closing, and not at all if that is over two days away', async () => {
    expect((await queueFor(at('2027-01-04T16:57:00Z')))!.dueAt).toEqual(at('2027-01-05T09:00:00Z'));
    // Closed Saturday and Sunday this time: Friday 17:30 to Monday 09:00 is too long.
    await db.delete(openingHours).where(eq(openingHours.weekday, 5));
    expect(await queueFor(at('2027-01-08T17:30:00Z'), { fromNumber: '+447700900555' })).toBeNull();
  });

  it.each([
    ['they got what they wanted', { jobSheet: { ...sheet, resolved: true }, outcome: 'faq' as const }],
    ['the sheet does not say', { jobSheet: { ...sheet, resolved: undefined } }],
    ['the number is withheld', { fromNumber: 'withheld' }],
    ['the number is not in the UK', { fromNumber: '+33612345678' }],
    ['the number costs extra to ring', { fromNumber: '+449098790123' }],
    ['it is a 070 number', { fromNumber: '+447012345678' }],
    ['it was our own call', { direction: 'outbound' as const }],
    ['the call was cut off by a fault', { endedReason: 'no-report' }],
    ['the call came from the business’s own line', { fromNumber: LINE }],
  ])('nobody when %s', async (_, over) => {
    expect(await queueFor(MON10, over)).toBeNull();
  });

  it('nobody when the owner has switched it off', async () => {
    await db.update(businesses).set({ callBackHangUps: false }).where(eq(businesses.id, s.biz.id));
    expect(await queueFor(MON10)).toBeNull();
  });

  it('once, however many times they hang up; and separately for each business', async () => {
    expect(await queueFor(MON10)).not.toBeNull();
    expect(await queueFor(plus(MON10, 4))).toBeNull();
    expect(await queueFor(plus(MON10, 8))).toBeNull();
    const other = await seedSalon(db, 'other');
    await db.update(businesses).set({ phoneNumber: '+441632960002' }).where(eq(businesses.id, other.biz.id));
    expect(await queueFor(plus(MON10, 9), { toNumber: '+441632960002' }, other.biz.id)).not.toBeNull();
    // They were rung at 10:07; hanging up again that day does not lead to another call. The next day it does.
    await start(new FakeDialler(), plus(MON10, 14));
    expect(await queueFor(plus(MON10, 60))).toBeNull();
    expect(await queueFor(plus(MON10, 25 * 60))).not.toBeNull();
  });

  it('is queued with the job sheet, before the owner is told', async () => {
    const call = await hangUp(MON10);
    await db.insert(outbox).values({ businessId: s.biz.id, kind: 'call.summarised', payload: { callId: call.id } });
    await processOutbox(db, plus(MON10, 3));
    expect(await rows()).toHaveLength(1);
  });
});

describe('ringing back', () => {
  it('rings once when due, and only once', async () => {
    await queueFor(MON10);
    const d = new FakeDialler();
    expect(await start(d, plus(MON10, 6))).toBe(0);
    const both = await Promise.all([start(d, plus(MON10, 7)), start(d, plus(MON10, 7))]);
    expect(both[0] + both[1]).toBe(1);
    await start(d, plus(MON10, 8));
    expect(d.dialled).toHaveLength(1);
    expect(d.dialled[0]).toMatchObject({ to: CALLER, from: LINE });
    expect((await rows())[0]).toMatchObject({ status: 'done', startedAt: plus(MON10, 7), provider: 'fake' });
  });

  it('says why it is ringing, and nothing about the earlier call', async () => {
    await queueFor(MON10);
    const d = new FakeDialler();
    await start(d, plus(MON10, 7));
    const { assistant } = d.dialled[0];
    expect(assistant.firstMessage).toBe("Hi, this is Sophie from Salon salon. We got cut off a moment ago, so I'm ringing you back. Just so you know, calls are recorded. How can I help?");
    expect(JSON.stringify(assistant)).not.toContain('Secret reason');
    expect(assistant.server.url).toBe('https://app.test/api/voice/vapi');
  });

  it('says "earlier" when it is no longer a moment ago', async () => {
    await queueFor(at('2027-01-04T16:57:00Z'));
    const d = new FakeDialler();
    await start(d, at('2027-01-05T09:00:00Z'));
    expect(d.dialled[0].assistant.firstMessage).toContain("You rang us earlier, so I'm ringing you back.");
  });

  it('does not ring someone who rang again and was helped', async () => {
    await queueFor(MON10);
    await hangUp(plus(MON10, 4), { outcome: 'booked', endedReason: 'assistant-ended-call' });
    const d = new FakeDialler();
    expect(await start(d, plus(MON10, 7))).toBe(0);
    expect(d.dialled).toHaveLength(0);
    expect((await rows())[0]).toMatchObject({ status: 'cancelled', reason: 'They rang again' });
    expect(await db.select().from(inboxItems)).toHaveLength(0);
  });

  it('waits while they are on the phone to us, and still rings if they hang up again', async () => {
    await queueFor(MON10);
    const again = await hangUp(plus(MON10, 6), { status: 'in_progress', outcome: null, jobSheet: null, summaryStatus: 'none' });
    const d = new FakeDialler();
    await start(d, plus(MON10, 7));
    expect((await rows())[0].status).toBe('queued');
    await db.update(calls).set({ status: 'ended', outcome: 'abandoned', summaryStatus: 'pending' }).where(eq(calls.id, again.id));
    await start(d, plus(MON10, 8));
    expect((await rows())[0].status).toBe('queued'); // the job sheet may yet say they were helped
    await db.update(calls).set({ jobSheet: sheet, summaryStatus: 'done' }).where(eq(calls.id, again.id));
    expect(await start(d, plus(MON10, 9))).toBe(1);
  });

  it('after an outage: never rings out of hours, or days late', async () => {
    await queueFor(MON10);
    const d = new FakeDialler();
    await start(d, at('2027-01-04T19:00:00Z'));
    expect((await rows())[0]).toMatchObject({ status: 'queued', dueAt: at('2027-01-05T09:00:00Z') });
    await start(d, at('2027-01-07T10:00:00Z'));
    expect((await rows())[0]).toMatchObject({ status: 'cancelled', reason: 'Too late to ring back' });
    expect(d.dialled).toHaveLength(0);
    // The owner was told we would ring them, so they need to know we did not.
    expect((await db.select().from(inboxItems))[0]).toMatchObject({ kind: 'callback', body: "We couldn't ring 07700 900999 back after they hung up. Please ring them." });
  });

  it('stops when switched off or when the line is taken away', async () => {
    await queueFor(MON10);
    await db.update(businesses).set({ callBackHangUps: false }).where(eq(businesses.id, s.biz.id));
    await start(new FakeDialler(), plus(MON10, 7));
    expect((await rows())[0]).toMatchObject({ status: 'cancelled', reason: 'Switched off' });
    await db.update(businesses).set({ callBackHangUps: true, phoneNumber: null }).where(eq(businesses.id, s.biz.id));
    await db.update(callbacks).set({ status: 'queued' });
    await start(new FakeDialler(), plus(MON10, 7));
    expect((await rows())[0]).toMatchObject({ status: 'cancelled', reason: 'No phone number set' });
  });

  it.each([[{ ok: false as const, error: 'line busy' }, 'line busy'], ['throw' as const, 'It is not known whether this rang']])('a failed attempt is not repeated (%j)', async (result, reason) => {
    await queueFor(MON10);
    const d = new FakeDialler(result);
    expect(await start(d, plus(MON10, 7))).toBe(0);
    await start(d, plus(MON10, 8));
    expect(d.dialled).toHaveLength(1);
    expect((await rows())[0]).toMatchObject({ status: 'failed', reason });
    expect(await db.select().from(inboxItems)).toHaveLength(1);
  });

  it('gives up on an attempt that died part way', async () => {
    await queueFor(MON10);
    await db.update(callbacks).set({ status: 'dialling', startedAt: plus(MON10, 7) });
    const d = new FakeDialler();
    await start(d, plus(MON10, 16));
    expect((await rows())[0].status).toBe('dialling');
    await start(d, plus(MON10, 18));
    expect((await rows())[0].status).toBe('failed');
    expect(d.dialled).toHaveLength(0);
  });
});

describe('the call-back as a call', () => {
  const event = (providerCallId: string) => ({ providerCallId, toNumber: LINE, fromNumber: CALLER, startedAt: plus(MON10, 7) });

  it('is recorded as ours; if nobody answers it is "no answer" and leads to no further call', async () => {
    await queueFor(MON10);
    await start(new FakeDialler({ ok: true, providerCallId: 'out-1' }), plus(MON10, 7));
    const [cb] = await rows();
    await startCall(db, event('out-1'));
    const ended = await endCall(db, { ...event('out-1'), endedAt: plus(MON10, 8), endedReason: 'customer-did-not-answer', transcript: [], recordingUrl: null, phoneCompanyCallId: null, costMicros: null });
    expect(ended!.call).toMatchObject({ id: cb.resultCallId, direction: 'outbound', outcome: 'no_answer', fromNumber: CALLER, toNumber: LINE });
    await summariseCall(db, ended!.call.id, new BasicJobSheetWriter());
    await processOutbox(db, plus(MON10, 9));
    expect(await rows()).toHaveLength(1);
  });

  it('is still ours when the phone service reports it before the dialler returns', async () => {
    await queueFor(MON10);
    const dialler: Dialler = { name: 'fake', dial: async () => { await startCall(db, event('out-2')); return { ok: true, providerCallId: 'out-2' }; } };
    await start(dialler, plus(MON10, 7));
    const [call] = await db.select().from(calls).where(eq(calls.providerCallId, 'out-2'));
    expect(call.direction).toBe('outbound');
    expect((await rows())[0]).toMatchObject({ status: 'done', resultCallId: call.id });
  });
});

describe('two runs at once, and bad rows', () => {
  const direct = async (over: Partial<typeof callbacks.$inferInsert> = {}) => {
    const call = await hangUp(MON10);
    return db.insert(callbacks).values({ businessId: s.biz.id, callId: call.id, phone: CALLER, dueAt: plus(MON10, 7), ...over }).returning();
  };

  it('the database itself refuses a second call-back waiting for the same person', async () => {
    await direct();
    await expect(direct()).rejects.toThrow();
    await direct({ status: 'done', startedAt: MON10 }); // one that is over does not count
  });

  it('checks again just before ringing that nobody has rung them today', async () => {
    await direct({ status: 'done', startedAt: plus(MON10, 6) });
    await direct();
    const d = new FakeDialler();
    expect(await start(d, plus(MON10, 7))).toBe(0);
    expect((await rows()).map((r) => r.reason)).toContain('Already rung back');
    expect(await db.select().from(inboxItems)).toHaveLength(0);
  });

  it('one that cannot be saved does not stop the next', async () => {
    const [bad] = await direct({ dueAt: plus(MON10, 6) });
    await direct({ phone: '+447700900555' });
    await breakRow(db, 'callbacks', 'id', bad.id);
    const d = new FakeDialler();
    expect(await start(d, plus(MON10, 8))).toBe(1);
    expect(d.dialled[0].to).toBe('+447700900555');
  });

  it('reads the clock for each call, so a long run does not ring after closing', async () => {
    await direct({ dueAt: at('2027-01-04T16:50:00Z') });
    await direct({ phone: '+447700900555', dueAt: at('2027-01-04T16:51:00Z') });
    let time = at('2027-01-04T16:55:00Z');
    const d: Dialler = { name: 'slow', dial: async () => { time = plus(time, 10); return { ok: true, providerCallId: null }; } };
    expect(await startCallbacks(db, d, () => time, OPTS)).toBe(1);
    expect((await rows()).find((r) => r.phone === '+447700900555')).toMatchObject({ status: 'queued', dueAt: at('2027-01-05T09:00:00Z') });
  });
});

describe('while the phone line is stopped', () => {
  it('nobody is rung: the owner is asked to', async () => {
    await queueFor(MON10);
    await db.update(businesses).set({ phonePausedAt: MON10 });
    const d = new FakeDialler();
    expect(await start(d, plus(MON10, 10))).toBe(0);
    expect(d.dialled).toEqual([]);
    expect((await rows())[0]).toMatchObject({ status: 'cancelled', reason: 'Phone line paused' });
    expect(await db.select().from(inboxItems)).toHaveLength(1);
    expect(await queueFor(plus(MON10, 60), { fromNumber: '+447700900555' })).toBeNull();
  });

  it('a business that has closed is not asked to do anything', async () => {
    await queueFor(MON10);
    await db.update(businesses).set({ closedAt: MON10 });
    expect(await start(new FakeDialler(), plus(MON10, 10))).toBe(0);
    expect((await rows())[0]).toMatchObject({ status: 'cancelled', reason: 'The business has closed' });
    expect(await db.select().from(inboxItems)).toHaveLength(0);
  });
});

describe('whether we may ring anyone', () => {
  const inbox = () => db.select().from(inboxItems);
  const PLEASE = 'They hung up before getting help. Please ring them back on 07700 900999.';

  it('a live business may not until a date is recorded: the owner is asked to, once', async () => {
    await db.update(company).set({ callBacksAgreedOn: null });
    expect(await queueFor(MON10)).toBeNull();
    expect(await queueFor(plus(MON10, 5))).toBeNull();
    expect(await rows()).toEqual([]);
    expect(await inbox()).toMatchObject([{ kind: 'callback', body: PLEASE }]);
  });
  it('taking the date away stops call-backs already waiting', async () => {
    await queueFor(MON10);
    await db.update(company).set({ callBacksAgreedOn: null });
    const d = new FakeDialler();
    expect(await start(d, plus(MON10, 8))).toBe(0);
    expect(d.dialled).toEqual([]);
    expect(await rows()).toMatchObject([{ status: 'cancelled', reason: 'Ringing people back is switched off' }]);
    expect(await inbox()).toHaveLength(1);
  });
  it('a practice business may, but only people on the approved list when it rings', async () => {
    await db.update(company).set({ callBacksAgreedOn: null });
    await db.update(businesses).set({ stage: 'practice' });
    await db.insert(approvedContacts).values({ name: 'Alex', mobile: CALLER });
    await queueFor(MON10);
    await db.delete(approvedContacts);
    const d = new FakeDialler();
    expect(await start(d, plus(MON10, 8))).toBe(0);
    expect(await rows()).toMatchObject([{ status: 'cancelled', reason: 'Practice: not rung' }]);
    expect(await inbox()).toEqual([]);
    await db.insert(approvedContacts).values({ name: 'Alex', mobile: CALLER });
    await queueFor(plus(MON10, 20));
    expect(await start(d, plus(MON10, 28))).toBe(1);
  });
});
