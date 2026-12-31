import { describe, it, expect, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { breakRow, createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import { businesses, calls, clients, inboxItems } from '@/db/schema';
import { startCall, endCall, closeStuckCalls, getActiveCall, recordAction, outcomeFor } from './call-lifecycle';
import type { CallEnd } from './types';

const NUMBER = '+441632960001';
const t0 = new Date('2027-01-04T10:00:00Z');

async function setup() {
  const db = await createTestDb();
  const s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: NUMBER }).where(eq(businesses.id, s.biz.id));
  return { db, s };
}
const start = (over: Partial<{ providerCallId: string; toNumber: string; fromNumber: string | null }> = {}) =>
  ({ providerCallId: 'v1', toNumber: '01632 960001', fromNumber: '+447700900999', startedAt: t0, ...over });
const end = (over: Partial<CallEnd> = {}): CallEnd => ({
  ...start(), endedAt: new Date(t0.getTime() + 95_000), endedReason: 'assistant-ended-call',
  transcript: [{ speaker: 'agent', text: 'Hi' }, { speaker: 'caller', text: 'Hello' }], recordingUrl: null, phoneCompanyCallId: null, costMicros: null, ...over,
});

describe('a number that is not the caller’s', () => {
  it("the business's own usual number counts as hidden", async () => {
    const { db, s } = await setup();
    await db.update(businesses).set({ usualNumber: '+442079460000' }).where(eq(businesses.id, s.biz.id));
    await db.insert(clients).values({ businessId: s.biz.id, name: 'Wrongly Joined', phone: '+442079460000' });
    expect(await startCall(db, start({ fromNumber: '020 7946 0000' }))).toMatchObject({ callerNumber: null, call: { fromNumber: 'withheld', clientId: null } });
  });
  it('so does the AI line itself', async () => {
    const { db } = await setup();
    expect(await startCall(db, start({ fromNumber: NUMBER }))).toMatchObject({ callerNumber: null, call: { fromNumber: 'withheld' } });
  });
  it.each(['+266696687', '+7378742833', '+2562533', '+8656696', '+86282452253', '86282452253', 'anonymous', 'Restricted', 'sip:x@example.com', ''])('nor is %j, which networks show for a hidden number', async (fromNumber) => {
    const { db, s } = await setup();
    await db.insert(clients).values({ businessId: s.biz.id, name: 'Wrongly Joined', phone: '+86282452253' });
    expect(await startCall(db, start({ fromNumber }))).toMatchObject({ callerNumber: null, call: { fromNumber: 'withheld', clientId: null } });
  });
  it('anyone else is themselves', async () => {
    const { db } = await setup();
    expect(await startCall(db, start({ fromNumber: '07700 900999' }))).toMatchObject({ callerNumber: '+447700900999', call: { fromNumber: '+447700900999' } });
  });
});

it('saves what the call cost and the phone company’s reference, even when the report is late', async () => {
  const { db } = await setup();
  const paid = { costMicros: 480_000, phoneCompanyCallId: 'CA1' };
  expect((await endCall(db, end(paid)))!.call).toMatchObject(paid);
  await startCall(db, start({ providerCallId: 'v2' }));
  await closeStuckCalls(db, new Date(t0.getTime() + 2 * 3600_000));
  expect((await endCall(db, end({ ...paid, providerCallId: 'v2' })))!.call).toMatchObject(paid);
});

describe('call lifecycle', () => {
  it('ignores a number no business uses', async () => {
    const { db } = await setup();
    expect(await startCall(db, start({ toNumber: '+441632960999' }))).toBeNull();
    expect(await db.select().from(calls)).toHaveLength(0);
  });

  it('creates one call per provider call id', async () => {
    const { db, s } = await setup();
    const a = await startCall(db, start());
    const b = await startCall(db, start());
    expect(a!.businessId).toBe(s.biz.id);
    expect(b!.call.id).toBe(a!.call.id);
    expect(a!.call.status).toBe('in_progress');
    expect(a!.call.outcome).toBeNull();
    expect(await db.select().from(calls)).toHaveLength(1);
  });

  it('records a withheld number and links a known caller', async () => {
    const { db, s } = await setup();
    expect((await startCall(db, start({ fromNumber: null })))!.call.fromNumber).toBe('withheld');
    const known = await startCall(db, start({ providerCallId: 'v2', fromNumber: '07700 900123' }));
    expect(known!.call.clientId).toBe(s.emma.id);
  });

  it('creates the call when a tool call arrives first', async () => {
    const { db } = await setup();
    const a = await getActiveCall(db, start({ providerCallId: 'early' }));
    expect(a!.call.providerCallId).toBe('early');
  });

  it('ends a call once and keeps the first report', async () => {
    const { db } = await setup();
    await startCall(db, start());
    const first = await endCall(db, end());
    const again = await endCall(db, end({ transcript: [{ speaker: 'caller', text: 'different' }] }));
    expect(first!.firstEnd).toBe(true);
    expect(again!.firstEnd).toBe(false);
    const [row] = await db.select().from(calls);
    expect(row.status).toBe('ended');
    expect(row.durationSeconds).toBe(95);
    expect(row.outcome).toBe('faq');
    expect(row.summaryStatus).toBe('pending');
    expect(row.transcript).toEqual(end().transcript);
  });

  it('works out the outcome from what happened', () => {
    expect(outcomeFor([], 'customer-ended-call')).toBe('abandoned');
    expect(outcomeFor([], 'assistant-ended-call')).toBe('faq');
    expect(outcomeFor([{ kind: 'message', inboxItemId: 'i' }, { kind: 'booked', bookingId: 'b' }], 'x')).toBe('booked');
    expect(outcomeFor([{ kind: 'callback', inboxItemId: 'i' }], 'x')).toBe('callback_requested');
    expect(outcomeFor([{ kind: 'error', tool: 'book' }], 'customer-ended-call')).toBe('abandoned');
  });

  it('turns a call that only hit errors into a follow-up message, once', async () => {
    const { db } = await setup();
    const a = await startCall(db, start());
    await recordAction(db, a!.call.id, { kind: 'error', tool: 'book' });
    await endCall(db, end());
    await endCall(db, end());
    const items = await db.select().from(inboxItems);
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe('message');
    expect(items[0].callId).toBe(a!.call.id);
    expect(items[0].body).toContain('Follow up needed');
    const [row] = await db.select().from(calls);
    expect(row.outcome).toBe('message');
  });

  it('an outgoing call nobody answered is "no answer"', () => {
    expect(outcomeFor([], 'customer-did-not-answer', { direction: 'outbound', callerSpoke: false })).toBe('no_answer');
    expect(outcomeFor([], 'assistant-ended-call', { direction: 'outbound', callerSpoke: true })).toBe('faq');
    expect(outcomeFor([{ kind: 'booked', bookingId: 'b' }], 'x', { direction: 'outbound', callerSpoke: false })).toBe('booked');
    expect(outcomeFor([], 'customer-ended-call', { direction: 'inbound', callerSpoke: false })).toBe('abandoned');
  });

  it('closes a call whose ending was never reported, after an hour', async () => {
    const { db } = await setup();
    await startCall(db, start({ providerCallId: 'old', fromNumber: null }));
    await startCall(db, start({ providerCallId: 'recent', fromNumber: null }));
    await db.update(calls).set({ startedAt: new Date(t0.getTime() + 2 * 60_000) }).where(eq(calls.providerCallId, 'recent'));
    const now = new Date(t0.getTime() + 61 * 60_000);
    expect(await closeStuckCalls(db, now)).toBe(1);
    expect(await closeStuckCalls(db, now)).toBe(0);
    const rows = Object.fromEntries((await db.select().from(calls)).map((c) => [c.providerCallId, c]));
    expect(rows.old).toMatchObject({ status: 'ended', endedReason: 'no-report', summaryStatus: 'pending', outcome: 'abandoned' });
    expect(rows.recent.status).toBe('in_progress');
  });

  it('closing a call that only hit errors still leaves the owner a follow-up', async () => {
    const { db } = await setup();
    const a = await startCall(db, start());
    await recordAction(db, a!.call.id, { kind: 'error', tool: 'book' });
    await closeStuckCalls(db, new Date(t0.getTime() + 61 * 60_000));
    expect(await db.select().from(inboxItems)).toHaveLength(1);
    expect((await db.select().from(calls))[0].outcome).toBe('message');
  });

  it('a report that arrives after the call was closed fills in what was said', async () => {
    const { db } = await setup();
    await startCall(db, start());
    await closeStuckCalls(db, new Date(t0.getTime() + 61 * 60_000));
    const late = await endCall(db, end({ recordingUrl: 'https://rec.test/1' }));
    expect(late!.firstEnd).toBe(false);
    expect((await db.select().from(calls))[0]).toMatchObject({
      endedReason: 'assistant-ended-call', durationSeconds: 95, transcript: end().transcript, recordingUrl: 'https://rec.test/1',
    });
    await endCall(db, end({ transcript: [] })); // a second report changes nothing
    expect((await db.select().from(calls))[0].transcript).toEqual(end().transcript);
  });
});

describe('one bad call', () => {
  it('does not stop the others being closed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { db } = await setup();
    const bad = await startCall(db, start({ providerCallId: 'bad' }));
    await startCall(db, start({ providerCallId: 'good' }));
    await breakRow(db, 'calls', 'id', bad!.call.id);
    expect(await closeStuckCalls(db, new Date(t0.getTime() + 61 * 60_000))).toBe(1);
  });
});
