import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import { businesses, calls, inboxItems } from '@/db/schema';
import { startCall, endCall, getActiveCall, recordAction, outcomeFor } from './call-lifecycle';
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
  transcript: [{ speaker: 'agent', text: 'Hi' }, { speaker: 'caller', text: 'Hello' }], recordingUrl: null, ...over,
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
});
