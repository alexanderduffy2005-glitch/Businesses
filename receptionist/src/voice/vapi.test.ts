import { describe, it, expect, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { findText } from '@/test/find-text';
import { seedSalon } from '@/test/fixtures';
import { approvedContacts, bookings, businesses, calls, clients, inboxItems, invoices } from '@/db/schema';
import { BasicJobSheetWriter } from '@/core/voice/job-sheet';
import type { RecordingStore } from '@/core/voice/recordings';
import { PAUSED_MESSAGE, PRACTICE_MESSAGE, parseVapi, checkSecret, handleVoice } from './vapi';
import { fakeStore } from '@/test/store';

const NUMBER = '+441632960001';
const SECRET = 'test-secret';
const call = { id: 'vc-1', startedAt: '2027-01-04T08:00:00.000Z' };
const base = { call, phoneNumber: { number: NUMBER }, customer: { number: '+447700900999' } };

afterEach(() => vi.unstubAllEnvs());

describe('parseVapi', () => {
  it('reads each message type', () => {
    const a = parseVapi({ message: { type: 'assistant-request', ...base } });
    expect(a).toEqual({ type: 'assistant-request', start: { providerCallId: 'vc-1', toNumber: NUMBER, fromNumber: '+447700900999', startedAt: new Date(call.startedAt) } });
    const t = parseVapi({ message: { type: 'tool-calls', ...base, toolCallList: [{ id: 't1', type: 'function', function: { name: 'find_times', arguments: '{"serviceId":"x"}' } }] } });
    expect(t).toMatchObject({ type: 'tool-calls', calls: [{ id: 't1', name: 'find_times', args: { serviceId: 'x' } }] });
    const e = parseVapi({ message: { type: 'end-of-call-report', ...base, endedReason: 'customer-ended-call', endedAt: '2027-01-04T08:02:00.000Z',
      artifact: { recordingUrl: 'https://r.test/a.mp3', messages: [{ role: 'system', message: 'x' }, { role: 'bot', message: 'Hi' }, { role: 'user', message: 'Hello' }] } } });
    expect(e).toMatchObject({ type: 'end-of-call-report', end: { endedReason: 'customer-ended-call', recordingUrl: 'https://r.test/a.mp3',
      transcript: [{ speaker: 'agent', text: 'Hi' }, { speaker: 'caller', text: 'Hello' }] } });
    expect(parseVapi({ message: { type: 'status-update', ...base } })).toEqual({ type: 'ignored' });
  });

  it('treats a missing caller as withheld and keeps unreadable arguments as text', () => {
    const t = parseVapi({ message: { type: 'tool-calls', call, phoneNumber: { number: NUMBER }, toolCallList: [{ id: 't1', function: { name: 'book', arguments: '{oops' } }] } });
    expect(t).toMatchObject({ start: { fromNumber: null }, calls: [{ args: '{oops' }] });
  });

  it('rejects a body that is not a Vapi message', () => {
    expect(parseVapi({})).toBeNull();
    expect(parseVapi({ message: { type: 'assistant-request' } })).toBeNull();
  });

  it('checks the secret', () => {
    expect(checkSecret('abc', 'abc')).toBe(true);
    expect(checkSecret('abd', 'abc')).toBe(false);
    expect(checkSecret(null, 'abc')).toBe(false);
    expect(checkSecret('abc', undefined)).toBe(false);
  });
});

async function handleSetup() {
  vi.stubEnv('VAPI_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('PUBLIC_BASE_URL', 'https://app.test');
  const db = await createTestDb();
  const s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: NUMBER }).where(eq(businesses.id, s.biz.id));
  const at = { now: new Date('2027-01-04T08:00:00Z') };
  const deferred: (() => Promise<void>)[] = [];
  const store: RecordingStore = fakeStore({ put: async () => {}, get: async () => null, delete: async () => {} });
  const deps = { db, now: () => at.now, writer: new BasicJobSheetWriter(), store,
    fetchFn: (async () => new Response(new Uint8Array([1]))) as typeof fetch, defer: (fn: () => Promise<void>) => { deferred.push(fn); } };
  const post = (message: object, secret: string | null = SECRET) => handleVoice(new Request('https://app.test/api/voice/vapi', {
    method: 'POST', headers: { 'content-type': 'application/json', ...(secret ? { 'x-vapi-secret': secret } : {}) }, body: JSON.stringify({ message }),
  }), deps);
  return { db, s, post, deferred, at };
}

describe('handleVoice', () => {
  const setup = handleSetup;

  it('refuses a request without the right secret and touches nothing', async () => {
    const { db, post } = await setup();
    expect((await post({ type: 'assistant-request', ...base }, 'wrong')).status).toBe(401);
    expect((await post({ type: 'assistant-request', ...base }, null)).status).toBe(401);
    vi.stubEnv('VAPI_WEBHOOK_SECRET', '');
    expect((await post({ type: 'assistant-request', ...base }, '')).status).toBe(401);
    expect(await db.select().from(calls)).toHaveLength(0);
  });

  it('answers a call with that business’s assistant', async () => {
    const { s, post } = await setup();
    const body = await (await post({ type: 'assistant-request', ...base })).json();
    expect(body.assistant.firstMessage).toContain(`thanks for calling ${s.biz.name}`);
    expect(body.assistant.server.url).toBe('https://app.test/api/voice/vapi');
  });

  it('says when the number is not set up', async () => {
    const { db, post } = await setup();
    const body = await (await post({ type: 'assistant-request', ...base, phoneNumber: { number: '+441632960999' } })).json();
    expect(body).toEqual({ error: 'This number is not set up.' });
    expect(await db.select().from(calls)).toHaveLength(0);
  });

  it('runs each tool call and answers in order, turning failures into errors', async () => {
    const { s, post } = await setup();
    const res = await post({ type: 'tool-calls', ...base, toolCallList: [
      { id: 'a', type: 'function', function: { name: 'find_times', arguments: JSON.stringify({ serviceId: s.cut.id, date: '2027-01-05' }) } },
      { id: 'b', type: 'function', function: { name: 'book', arguments: '{oops' } },
    ] });
    expect(res.status).toBe(200);
    const { results } = await res.json();
    expect(results.map((r: { toolCallId: string }) => r.toolCallId)).toEqual(['a', 'b']);
    expect(results[0].result).toContain('Free times');
    expect(results[1].error).toBeTruthy();
  });

  it('runs a repeated tool call once and gives the same answer', async () => {
    const { db, post } = await setup();
    const msg = { type: 'tool-calls', ...base, toolCallList: [
      { id: 'same', type: 'function', function: { name: 'take_message', arguments: JSON.stringify({ name: 'Tom', message: 'Call me' }) } },
    ] };
    const a = await (await post(msg)).json();
    const b = await (await post(msg)).json();
    expect(b).toEqual(a);
    expect(await db.select().from(inboxItems)).toHaveLength(1);
  });

  it('summarises a call once even if the report arrives twice', async () => {
    const { db, post, deferred } = await setup();
    const report = { type: 'end-of-call-report', ...base, endedReason: 'assistant-ended-call', endedAt: '2027-01-04T08:01:00.000Z',
      artifact: { recordingUrl: 'https://r.test/a.mp3', messages: [{ role: 'user', message: 'Is there parking?' }] } };
    await post(report);
    await post(report);
    expect(deferred).toHaveLength(1);
    await deferred[0]();
    const [c] = await db.select().from(calls);
    expect(c.summaryStatus).toBe('done');
    expect(c.recordingPath).toBe(`${c.id}.mp3`);
    expect(c.recordingUrl).toBe('https://r.test/a.mp3');
  });

  const end = (id: string) => ({ type: 'end-of-call-report', ...base, call: { ...call, id }, endedReason: 'customer-ended-call', endedAt: '2027-01-04T08:02:00.000Z', artifact: { messages: [{ role: 'user', message: 'Hello' }] } });

  it.each(['phonePausedAt', 'closedAt'] as const)('callers to a stopped line (%s) hear why, and nothing is recorded or charged', async (field) => {
    const { db, post } = await setup();
    await db.update(businesses).set({ [field]: new Date() });
    expect(await (await post({ type: 'assistant-request', ...base })).json()).toEqual({ error: PAUSED_MESSAGE });
    expect((await post(end('vc-1'))).status).toBe(200);
    expect(await db.select().from(calls)).toHaveLength(0);
  });

  it('a call already going on when the line is paused finishes normally', async () => {
    const { db, s, post, deferred } = await setup();
    await post({ type: 'assistant-request', ...base });
    await db.update(businesses).set({ phonePausedAt: new Date() });
    const r = await (await post({ type: 'tool-calls', ...base, toolCallList: [{ id: 't1', function: { name: 'book', arguments: { serviceId: s.cut.id, staffId: s.sarah.id, startsAt: '2027-01-05T10:00:00.000Z', name: 'Jane Doe' } } }] })).json();
    expect(r.results[0].error).toBeUndefined();
    await post(end('vc-1'));
    for (const fn of deferred) await fn();
    expect(await db.select().from(calls)).toMatchObject([{ status: 'ended', outcome: 'booked', summaryStatus: 'done', durationSeconds: 120 }]);
  });

  it('a failed payment does not stop the phone', async () => {
    const { db, s, post } = await setup();
    const then = new Date('2026-12-01T10:00:00Z');
    await db.insert(invoices).values({ businessId: s.biz.id, businessName: 'x', providerInvoiceId: 'i', status: 'failed', totalPence: 1, issuedAt: then, firstFailedAt: then, lastEventAt: then });
    expect((await (await post({ type: 'assistant-request', ...base })).json()).assistant).toBeTruthy();
  });

  it('a late tool call on a call whose caller has been deleted does nothing', async () => {
    const { db, post } = await setup();
    await post({ type: 'assistant-request', ...base });
    await db.update(calls).set({ status: 'ended', erasedAt: new Date(), fromNumber: 'deleted' });
    const r = await (await post({ type: 'tool-calls', ...base, toolCallList: [{ id: 't1', function: { name: 'take_message', arguments: { name: 'Jane Doe', message: 'Ring me' } } }] })).json();
    expect(r.results[0].error).toBeTruthy();
    await post(end('vc-1'));
    expect(await findText(db, 'Jane')).toEqual([]);
    expect(await db.select().from(calls)).toMatchObject([{ toolResults: {}, transcript: null, fromNumber: 'deleted' }]);
    expect(await db.select().from(inboxItems)).toHaveLength(0);
  });
});

describe('real phone calls', () => {
  it('reads the cost and the phone company’s reference', () => {
    const m = { type: 'end-of-call-report', ...base, call: { ...call, phoneCallProviderId: 'CA1' }, cost: 0.48 };
    expect(parseVapi({ message: m })).toMatchObject({ end: { costMicros: 480_000, phoneCompanyCallId: 'CA1' } });
    for (const cost of [undefined, 'free', -1, Infinity]) expect(parseVapi({ message: { ...m, call, cost } })).toMatchObject({ end: { costMicros: null, phoneCompanyCallId: null } });
  });

  it('books under the number the caller gives, not the forwarded one', async () => {
    const { db, s, post } = await handleSetup();
    await db.update(businesses).set({ usualNumber: '+442079460000' });
    const forwarded = { ...base, customer: { number: '+442079460000' } };
    const ask = async (args: object) => (await (await post({ type: 'tool-calls', ...forwarded, toolCallList: [{ id: `t${JSON.stringify(args).length}`, function: { name: 'book', arguments: JSON.stringify(args) } }] })).json()).results[0];
    const slot = { serviceId: s.cut.id, staffId: s.sarah.id, startsAt: '2027-01-05T10:00:00.000Z', name: 'Priya Shah' };
    expect((await ask(slot)).error).toMatch(/number/i);
    expect((await ask({ ...slot, phone: '07700 900777' })).result).toMatch(/booked/i);
    expect(await db.select().from(bookings)).toHaveLength(1);
    expect((await db.select().from(clients)).map((c) => c.phone)).toContain('+447700900777');
    expect((await db.select().from(clients)).map((c) => c.phone)).not.toContain('+442079460000');
  });

  it('after 12 minutes every answer to the agent says to finish', async () => {
    const { post, at } = await handleSetup();
    const ask = async (id: string, name = 'list_services') => (await (await post({ type: 'tool-calls', ...base, toolCallList: [{ id, function: { name, arguments: '{}' } }] })).json()).results[0];
    const END = 'This call must end soon. Finish up and say goodbye.';
    at.now = new Date('2027-01-04T08:11:59Z');
    expect((await ask('a')).result).not.toContain(END);
    at.now = new Date('2027-01-04T08:12:00Z');
    expect((await ask('b')).result).toContain(END);
    expect((await ask('c', 'book')).error).toContain(END);
  });
});

describe('a practice line', () => {
  async function practice() {
    const x = await handleSetup();
    await x.db.update(businesses).set({ stage: 'practice', usualNumber: '+442079460000' });
    await x.db.insert(approvedContacts).values([{ name: 'Alex', mobile: '+447700900123' }, { name: 'Shop', mobile: '+442079460000' }]);
    const ask = async (number?: string) => (await x.post({ type: 'assistant-request', call, phoneNumber: { number: NUMBER }, ...(number ? { customer: { number } } : {}) })).json();
    return { ...x, ask };
  }

  it('a stranger hears a polite message, and nothing is kept about them', async () => {
    const { db, ask, post } = await practice();
    expect(await ask('+447700900999')).toEqual({ error: PRACTICE_MESSAGE });
    expect(await ask()).toEqual({ error: PRACTICE_MESSAGE }); // hidden
    expect(await ask('+442079460000')).toEqual({ error: PRACTICE_MESSAGE }); // forwarded: could be anyone
    await post({ type: 'end-of-call-report', ...base, endedReason: 'x', endedAt: '2027-01-04T08:02:00.000Z', artifact: { messages: [] } });
    expect(await db.select().from(calls)).toEqual([]);
  });

  it('someone approved gets the agent, and a call already open carries on', async () => {
    const { db, ask, post } = await practice();
    expect((await ask('07700 900123')).assistant.firstMessage).toContain('thanks for calling');
    await db.delete(approvedContacts);
    const r = await (await post({ type: 'tool-calls', ...base, customer: { number: '+447700900123' }, toolCallList: [{ id: 'a', function: { name: 'list_services', arguments: '{}' } }] })).json();
    expect(r.results[0].result).toBeTruthy();
  });

  it('a paused one still says it is paused', async () => {
    const { db, ask } = await practice();
    await db.update(businesses).set({ phonePausedAt: new Date() });
    expect(await ask('+447700900123')).toEqual({ error: PAUSED_MESSAGE });
  });
});
