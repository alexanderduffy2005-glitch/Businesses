import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { seedSalon, addBooking, addCall, addPlan } from '@/test/fixtures';
import { businesses, calls, clients, messages, users } from '@/db/schema';
import type { Db } from '@/db/client';
import { health } from '../health';
import { startCall, endCall } from '../voice/call-lifecycle';
import { runAction } from '../voice/actions';
import { BasicJobSheetWriter } from '../voice/job-sheet';
import { handleNotify, runTick, type TickDeps } from './tick';
import { testSenders } from './senders';
import { getPayments } from '../billing/payments';
import { playPayment } from '../billing/test-payments';
import { fakeStore } from '@/test/store';

const fail = vi.hoisted(() => ({ events: false }));
vi.mock('./queue', async (importOriginal) => {
  const real = await importOriginal<typeof import('./queue')>();
  return { ...real, processOutbox: (...a: Parameters<typeof real.processOutbox>) => {
    if (fail.events) throw new Error('database went away');
    return real.processOutbox(...a);
  } };
});

const LINE = '+441632960001';
const now = new Date('2027-01-04T10:00:00Z');

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>;
beforeEach(async () => {
  vi.stubEnv('PUBLIC_BASE_URL', 'https://app.test');
  vi.stubEnv('VAPI_WEBHOOK_SECRET', 'x');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = await createTestDb();
  s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: LINE, notifyMobile: '+447700900001', notifyEmail: 'owner@example.com' }).where(eq(businesses.id, s.biz.id));
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); fail.events = false; });

const deps = (over: Partial<TickDeps> = {}): TickDeps => ({
  db, now, writer: new BasicJobSheetWriter(), store: () => fakeStore({ put: async () => {}, get: async () => null, delete: async () => {} }),
  fetchFn: (async () => new Response(new Uint8Array([1]))) as typeof fetch, senders: testSenders, payments: getPayments, ...over,
});
/** A call that booked Jane in, ended, with its job sheet still to write. */
async function bookedCall() {
  const e = { providerCallId: 'v1', toNumber: LINE, fromNumber: '+447700900999', startedAt: new Date('2027-01-04T09:55:00Z') };
  const active = (await startCall(db, e))!;
  await runAction({ db, active, callerNumber: e.fromNumber, now }, 'book', { serviceId: s.cut.id, staffId: s.sarah.id, startsAt: '2027-01-06T10:00:00.000Z', name: 'Jane Doe' });
  await endCall(db, { ...e, endedAt: now, endedReason: 'assistant-ended-call', transcript: [{ speaker: 'caller', text: 'Hi' }], recordingUrl: 'https://rec.test/1', phoneCompanyCallId: null, costMicros: null });
}

describe('the minute-by-minute run', () => {
  it('takes a finished call all the way to its messages, once', async () => {
    await bookedCall();
    expect(await runTick(deps())).toEqual({
      stuckCalls: 0, jobSheets: 1, recordings: 1, events: 2, reminders: 0, reports: 1, sent: 3, failed: 0, skipped: 1, callBacks: 0, billing: 0, extras: 0, cleanedUp: 0, alerts: 0, errors: [],
    });
    expect(await runTick(deps())).toMatchObject({ events: 0, sent: 0, skipped: 0 });
  });

  it('billing runs with everything else, and payments being switched wrongly never stops messages', async () => {
    await addPlan(db, s.biz.id);
    await playPayment(db, s.biz.id, 'sign-up', new Date('2026-12-01T10:00:00Z'));
    await addCall(db, s.biz.id, null, { startedAt: new Date('2026-12-10T10:00:00Z'), durationSeconds: 301 * 60 });
    await bookedCall();
    const r = await runTick(deps({ payments: () => { throw new Error('Live payments are not available yet'); } }));
    expect(r).toMatchObject({ billing: 2, extras: 0, errors: ['extras'], sent: 3, recordings: 1 });
    expect(await runTick(deps())).toMatchObject({ billing: 0, extras: 1, errors: [] });
  });

  it('clears out old recordings once a night', async () => {
    const deleted: string[] = [];
    const store = fakeStore({ put: async () => {}, get: async () => null, delete: async (k: string) => { deleted.push(k); } });
    const old = await addCall(db, s.biz.id, s.emma.id, { startedAt: new Date('2026-09-01T10:00:00Z'), recordingPath: 'x.mp3' });
    expect(await runTick(deps({ store: () => store }))).toMatchObject({ cleanedUp: 1, errors: [] });
    expect(await runTick(deps({ store: () => store }))).toMatchObject({ cleanedUp: 0 });
    expect(deleted).toEqual([`${old.id}.mp3`]);
  });

  it('a job sheet that cannot be written yet does not hold up the client', async () => {
    await bookedCall();
    const r = await runTick(deps({ writer: { write: async () => { throw new Error('model down'); } } }));
    expect(r).toMatchObject({ jobSheets: 0, sent: 1, errors: [] });
  });

  it('a recording that cannot be copied does not hold up messages', async () => {
    await bookedCall();
    expect(await runTick(deps({ fetchFn: async () => { throw new Error('offline'); } }))).toMatchObject({ recordings: 0, sent: 3 });
  });

  it('one part failing does not stop the rest', async () => {
    fail.events = true;
    await db.update(clients).set({ email: null }).where(eq(clients.id, s.emma.id));
    await addBooking(db, s, new Date('2027-01-05T10:00:00Z'), { timeSetAt: new Date('2026-12-28T10:00:00Z') });
    const r = await runTick(deps());
    expect(r).toMatchObject({ errors: ['events'], sent: 1 });
    expect(r.reminders).toBe(2);
  });

  it('refuses to start without the web address links point to', async () => {
    vi.stubEnv('PUBLIC_BASE_URL', '');
    await bookedCall();
    await expect(runTick(deps())).rejects.toThrow('PUBLIC_BASE_URL is not set');
    expect(await db.select().from(messages)).toHaveLength(0);
    expect((await db.select().from(calls))[0].summaryStatus).toBe('pending');
  });
});

describe('the web address that runs it', () => {
  const post = (auth?: string) => handleNotify(new Request('https://app.test/api/notify', { method: 'POST', headers: auth ? { authorization: auth } : {} }), async () => deps());

  it('needs the secret', async () => {
    vi.stubEnv('NOTIFY_SECRET', 'let-me-in');
    expect((await post()).status).toBe(401);
    expect((await post('Bearer wrong')).status).toBe(401);
    expect((await post('let-me-in')).status).toBe(401);
    const ok = await post('Bearer let-me-in');
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ errors: [] });
    vi.stubEnv('NOTIFY_SECRET', '');
    expect((await post('Bearer let-me-in')).status).toBe(401);
    expect((await post('Bearer ')).status).toBe(401);
    vi.stubEnv('CRON_SECRET', 'the-host');
    expect((await post('Bearer the-host')).status).toBe(200);
    expect((await post('Bearer let-me-in')).status).toBe(401);
  });

  it('reports a failure as a failure, so whatever runs it can raise the alarm', async () => {
    vi.stubEnv('NOTIFY_SECRET', 'let-me-in');
    fail.events = true;
    const r = await post('Bearer let-me-in');
    expect(r.status).toBe(500);
    expect(await r.json()).toMatchObject({ errors: ['events'] });
  });
});

describe('slow work', () => {
  it('a recording that never downloads does not hold up messages', async () => {
    await bookedCall();
    void runTick(deps({ fetchFn: () => new Promise(() => {}) }));
    await vi.waitFor(async () => expect((await db.select().from(messages)).filter((m) => m.status === 'sent')).toHaveLength(3), { timeout: 5000 });
  });
});

describe('when something is set up wrongly', () => {
  it('messages switched wrongly do not stop the parts that send nothing, and nothing waiting is lost', async () => {
    await bookedCall();
    const wrong = () => { throw new Error('MESSAGING_MODE must be test or live'); };
    expect(await runTick(deps({ senders: wrong }))).toMatchObject({ errors: ['messages'], jobSheets: 1, recordings: 1, events: 2, sent: 0 });
    expect(await runTick(deps())).toMatchObject({ sent: 3, errors: [] });
  });
  it('a recording store that cannot be opened stops only recordings', async () => {
    await bookedCall();
    expect(await runTick(deps({ store: () => { throw new Error('SUPABASE_URL is not set'); } }))).toMatchObject({ sent: 3, errors: ['recordings', 'cleanedUp'] });
  });
  it('notes each run, and tells the founder after three failures', async () => {
    await db.insert(users).values({ email: 'me@example.com', name: 'Me', role: 'founder', passwordHash: 'x' });
    const bad = deps({ payments: () => { throw new Error('no'); }, store: () => { throw new Error('no'); } });
    expect((await runTick(bad)).alerts).toBe(0);
    expect(await health(db, now)).toEqual({ ok: true, why: [] });
    await runTick(bad);
    expect((await runTick(bad)).alerts).toBe(0);
    expect((await runTick(bad)).alerts).toBeGreaterThan(0);
    expect((await runTick(bad)).alerts).toBe(0);
  });
});
