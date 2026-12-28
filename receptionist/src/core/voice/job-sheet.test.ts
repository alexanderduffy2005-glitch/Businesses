import { describe, it, expect, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { breakRow, createTestDb } from '@/test/db';
import { addCall, seedSalon } from '@/test/fixtures';
import { businesses, calls, clients, inboxItems, outbox, type JobSheet } from '@/db/schema';
import { closeStuckCalls, startCall, endCall } from './call-lifecycle';
import { runAction } from './actions';
import {
  buildJobSheetInput, summariseCall, retryPendingSummaries, BasicJobSheetWriter, ClaudeJobSheetWriter, defaultWriter,
  type JobSheetInput, type JobSheetWriter,
} from './job-sheet';

const NUMBER = '+441632960001';
const now = new Date('2027-01-04T08:00:00Z');
const sheet: JobSheet = { headline: 'Cut & colour, Priya, Tue 10:00', wants: 'A cut and colour.', todo: ['Prepare colour chart'], where: null, when: 'Tue 5 Jan 10:00', details: [], promised: [], urgency: 'normal' };

class Stub implements JobSheetWriter {
  inputs: JobSheetInput[] = [];
  constructor(private fail = false) {}
  async write(i: JobSheetInput) { this.inputs.push(i); if (this.fail) throw new Error('model down'); return sheet; }
}

type Seeded = Awaited<ReturnType<typeof seedSalon>>;
async function endedCall(toolFor?: (s: Seeded) => { name: string; args: Record<string, unknown> }) {
  const db = await createTestDb();
  const s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: NUMBER }).where(eq(businesses.id, s.biz.id));
  const e = { providerCallId: 'v1', toNumber: NUMBER, fromNumber: '+447700900999', startedAt: now };
  const active = (await startCall(db, e))!;
  const tool = toolFor?.(s);
  if (tool) await runAction({ db, active, callerNumber: e.fromNumber, now }, tool.name, tool.args);
  await endCall(db, { ...e, endedAt: new Date(now.getTime() + 60_000), endedReason: 'assistant-ended-call', recordingUrl: null, phoneCompanyCallId: null, costMicros: null,
    transcript: [{ speaker: 'caller', text: 'Can I book a cut and colour?' }] });
  return { db, s, callId: active.call.id };
}
const book = (s: Seeded) => ({ name: 'book', args: { serviceId: s.cut.id, staffId: s.sarah.id, startsAt: '2027-01-05T10:00:00.000Z', name: 'Priya Patel' } });

afterEach(() => vi.unstubAllEnvs());

describe('job sheet', () => {
  it('gives the writer the facts of what the server did', async () => {
    const { db, callId } = await endedCall(book);
    const input = await buildJobSheetInput(db, callId);
    expect(input.facts.join('\n')).toContain('Booked Cut & colour with Sarah');
    expect(input.outcome).toBe('booked');
  });

  it('stores the sheet once, keeps the headline as the summary and queues the email', async () => {
    const { db, callId } = await endedCall(() => ({ name: 'take_message', args: { message: 'Call me' } }));
    const w = new Stub();
    expect(await summariseCall(db, callId, w)).toBe('done');
    expect(await summariseCall(db, callId, w)).toBe('skipped');
    const [c] = await db.select().from(calls);
    expect(c.jobSheet).toEqual(sheet);
    expect(c.summary).toBe(sheet.headline);
    expect(c.summaryStatus).toBe('done');
    expect((await db.select().from(outbox).where(eq(outbox.kind, 'call.summarised'))).map((r) => r.payload)).toEqual([{ callId }]);
    // The caller's own message stays as it was: staff can read the inbox, and the sheet can hold call details.
    expect((await db.select().from(inboxItems))[0].body).toBe('Call me');
  });

  it('never runs two writers for the same call at once', async () => {
    const { db, callId } = await endedCall(book);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let started = 0;
    const slow: JobSheetWriter = { write: async () => { started++; await gate; return sheet; } };
    const first = summariseCall(db, callId, slow);
    await vi.waitFor(() => expect(started).toBe(1));
    expect(await summariseCall(db, callId, slow)).toBe('skipped');
    expect(await retryPendingSummaries(db, slow)).toBe(0);
    release();
    expect(await first).toBe('done');
    expect(await db.select().from(outbox).where(eq(outbox.kind, 'call.summarised'))).toHaveLength(1);
  });

  it('lets the retry script take over a run that died part way', async () => {
    const { db, callId } = await endedCall(book);
    await db.update(calls).set({ summaryClaimedAt: new Date(Date.now() - 11 * 60_000), summaryAttempts: 1 }).where(eq(calls.id, callId));
    expect(await summariseCall(db, callId, new Stub())).toBe('done');
  });

  it('after three failed tries, stores a plain job sheet so the owner still hears about the call', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { db, callId } = await endedCall(book);
    const bad = new Stub(true);
    expect(await summariseCall(db, callId, bad)).toBe('failed');
    expect((await db.select().from(calls))[0]).toMatchObject({ summaryStatus: 'failed', summaryAttempts: 1 });
    expect(await retryPendingSummaries(db, bad)).toBe(0);
    expect(await db.select().from(outbox).where(eq(outbox.kind, 'call.summarised'))).toHaveLength(0);
    expect(await retryPendingSummaries(db, bad)).toBe(1);
    const [c] = await db.select().from(calls);
    expect(c.summaryStatus).toBe('done');
    expect(c.jobSheet?.headline).toContain('Booked Cut & colour');
    expect(await db.select().from(outbox).where(eq(outbox.kind, 'call.summarised'))).toHaveLength(1);
    expect(await retryPendingSummaries(db, bad)).toBe(0);
    expect(bad.inputs).toHaveLength(3);
  });

  it('a last try that died part way ends with the plain sheet', async () => {
    const { db, callId } = await endedCall(book);
    const w = new Stub();
    await db.update(calls).set({ summaryClaimedAt: new Date(Date.now() - 9 * 60_000), summaryAttempts: 3 }).where(eq(calls.id, callId));
    expect(await retryPendingSummaries(db, w)).toBe(0);
    await db.update(calls).set({ summaryClaimedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(calls.id, callId));
    expect(await retryPendingSummaries(db, w)).toBe(1);
    expect((await db.select().from(calls))[0].summaryStatus).toBe('done');
    expect(w.inputs).toHaveLength(0);
  });

  it('a call closed without a report gets a job sheet that says so', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    await db.update(businesses).set({ phoneNumber: NUMBER }).where(eq(businesses.id, s.biz.id));
    const e = { providerCallId: 'v1', toNumber: NUMBER, fromNumber: '+447700900999', startedAt: now };
    const active = (await startCall(db, e))!;
    const t = book(s);
    await runAction({ db, active, callerNumber: e.fromNumber, now }, t.name, t.args);
    await closeStuckCalls(db, new Date(now.getTime() + 61 * 60_000));
    expect(await retryPendingSummaries(db, new BasicJobSheetWriter())).toBe(1);
    expect((await buildJobSheetInput(db, active.call.id)).facts.at(-1)).toBe('The phone service did not report how this call ended.');
    const [c] = await db.select().from(calls);
    expect(c.outcome).toBe('booked');
    expect(c.jobSheet?.headline).toContain('Booked Cut & colour');
    expect(await db.select().from(outbox).where(eq(outbox.kind, 'call.summarised'))).toHaveLength(1);
  });

  it('retries a pending summary', async () => {
    const { db } = await endedCall();
    expect(await retryPendingSummaries(db, new Stub())).toBe(1);
  });

  it('writes a plain job sheet without AI, with the client address as where', async () => {
    const { db, callId } = await endedCall(book);
    await db.update(clients).set({ address: '1 Elm Road, SW4 7QR' }).where(eq(clients.name, 'Priya Patel'));
    const js = await new BasicJobSheetWriter().write(await buildJobSheetInput(db, callId));
    expect(js.headline).toContain('Booked');
    expect(js.where).toBe('1 Elm Road, SW4 7QR');
  });

  it('uses the plain writer when there is no API key', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    expect(defaultWriter()).toBeInstanceOf(BasicJobSheetWriter);
  });

  it('treats a refusal from the model as a failure', async () => {
    const fake = { beta: { messages: { parse: async () => ({ stop_reason: 'refusal', parsed_output: null }) } } };
    const w = new ClaudeJobSheetWriter(fake as never);
    await expect(w.write({ businessName: 'X', transcript: [], outcome: 'faq', facts: [], client: null })).rejects.toThrow(/refus/);
  });

  describe('did the caller get what they rang for', () => {
    const plain = async (transcript: JobSheetInput['transcript'], facts: string[] = []) =>
      (await new BasicJobSheetWriter().write({ businessName: 'X', transcript, outcome: 'abandoned', facts, client: null })).resolved;
    const caller = { speaker: 'caller' as const, text: 'Do you have parking?' };

    it('the plain writer judges by how the call ended', async () => {
      expect(await plain([])).toBe(false);
      expect(await plain([{ speaker: 'agent', text: 'Hello, how can I help?' }])).toBe(false);
      expect(await plain([caller, { speaker: 'agent', text: 'I have 9 o’clock. Shall I book that?' }])).toBe(false);
      expect(await plain([caller, { speaker: 'agent', text: 'Yes, just behind us.' }])).toBe(true);
      expect(await plain([], ['Message saved: ring me'])).toBe(true);
      expect(await plain([], ['The phone service did not report how this call ended.'])).toBe(false);
    });

    it('someone who hangs up happy counts as answered, not as hung up', async () => {
      const outcome = async (resolved: boolean) => {
        const { db, callId } = await endedCall();
        await db.update(calls).set({ outcome: 'abandoned', endedReason: 'customer-ended-call' }).where(eq(calls.id, callId));
        await summariseCall(db, callId, { write: async () => ({ ...sheet, resolved }) });
        return (await db.select().from(calls))[0].outcome;
      };
      expect(await outcome(true)).toBe('faq');
      expect(await outcome(false)).toBe('abandoned');
    });
  });
});

describe('awkward calls', () => {
  it('cutting long words short never splits an emoji, which the database would refuse', async () => {
    const said = `${'a'.repeat(599)}😀 and more`;
    const s = await new BasicJobSheetWriter().write({ businessName: 'x', transcript: [{ speaker: 'caller', text: said }], outcome: 'faq', facts: [`${'b'.repeat(111)}😀!`], client: null });
    expect(s.wants.isWellFormed()).toBe(true);
    expect(s.headline.isWellFormed()).toBe(true);
  });

  it('a call that cannot be saved does not stop the next', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { db, s, callId } = await endedCall(book);
    const old = { status: 'ended' as const, summaryStatus: 'pending' as const, summaryAttempts: 3, summaryClaimedAt: new Date(Date.now() - 11 * 60_000) };
    await db.update(calls).set(old).where(eq(calls.id, callId));
    const next = await addCall(db, s.biz.id, null, old);
    await breakRow(db, 'calls', 'id', callId);
    expect(await retryPendingSummaries(db, new Stub())).toBe(1);
    expect((await db.select().from(calls).where(eq(calls.id, next.id)))[0].summaryStatus).toBe('done');
  });

  it('stops starting new job sheets once its time is up', async () => {
    const { db, s } = await endedCall();
    for (let i = 0; i < 2; i++) await addCall(db, s.biz.id, null, { summaryStatus: 'pending' });
    vi.useFakeTimers({ toFake: ['Date'] }); // so a busy computer cannot change the answer
    const slow: JobSheetWriter = { write: async () => { vi.setSystemTime(Date.now() + 20); return sheet; } };
    try { expect(await retryPendingSummaries(db, slow, { budgetMs: 10 })).toBe(1); } finally { vi.useRealTimers(); }
  });

  it('the AI gets a minute, not ten', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-test');
    expect(new ClaudeJobSheetWriter()).toMatchObject({ client: { timeout: 60_000, maxRetries: 1 } });
  });
});
