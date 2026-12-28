/** Every simulated call, followed through to the exact messages it sends. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { seedSalon, addBooking } from '@/test/fixtures';
import { bookings, businesses, callbacks, calls, company, messages, staff } from '@/db/schema';
import { BasicJobSheetWriter } from '@/core/voice/job-sheet';
import { getPayments } from '@/core/billing/payments';
import { runTick } from '@/core/notify/tick';
import { testSenders } from '@/core/notify/senders';
import type { Senders } from '@/core/notify/types';
import { handleVoice } from './vapi';
import { playScenario } from './sim';
import { scenarios } from './scenarios';
import { fakeStore } from '@/test/store';

const fail = vi.hoisted(() => ({ createBooking: false }));
vi.mock('@/core/bookings', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/core/bookings')>();
  return { ...real, createBooking: (...a: Parameters<typeof real.createBooking>) => {
    if (fail.createBooking) throw new Error('database went away');
    return real.createBooking(...a);
  } };
});

const NUMBER = '+441632960001', SECRET = 'test-secret';
const NOW = new Date('2027-01-05T10:00:00Z'); // a Tuesday, open
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

beforeEach(() => {
  vi.stubEnv('VAPI_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('PUBLIC_BASE_URL', 'https://app.test');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); fail.createBooking = false; });

const store = fakeStore({ put: async () => {}, get: async () => null, delete: async () => {} });
const fetchFn = (async () => new Response(new Uint8Array([1]))) as typeof fetch;

async function world() {
  const db = await createTestDb();
  const s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: NUMBER, notifyMobile: '+447700900001', notifyEmail: 'owner@example.com' }).where(eq(businesses.id, s.biz.id));
  await db.update(staff).set({ mobile: '+447700900002', email: 'sarah@example.com', sendJobSheets: true }).where(eq(staff.id, s.sarah.id));
  await db.insert(company).values({ id: 1, callBacksAgreedOn: '2027-01-01' });
  return { db, s };
}
type World = Awaited<ReturnType<typeof world>>;

async function play({ db, s }: World, name: string, startedAt = NOW) {
  const deferred: Promise<void>[] = [];
  const send = (body: unknown, secret: string) => handleVoice(new Request('https://app.test/api/voice/vapi', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-vapi-secret': secret }, body: JSON.stringify(body),
  }), { db, now: () => startedAt, writer: new BasicJobSheetWriter(), store, fetchFn, defer: (fn) => { deferred.push(fn()); } });
  const scenario = scenarios.find((x) => x.name === name);
  if (!scenario) throw new Error(`no scenario ${name}`);
  await playScenario(scenario, send, { providerCallId: `sim-${name}`, to: NUMBER, secret: SECRET, startedAt, onHook: async () => {
    await addBooking(db, s, new Date('2027-01-06T09:00:00Z'), { source: 'owner', timeSetAt: NOW });
  } });
  await Promise.all(deferred);
}
const tick = async (x: World, now: Date, senders: Senders = testSenders()) => {
  const r = await runTick({ db: x.db, now, writer: new BasicJobSheetWriter(), store: () => store, fetchFn, senders: () => senders, payments: getPayments });
  expect(r.errors).toEqual([]);
};
const sent = async (x: World) => (await x.db.select().from(messages)).map((m) => `${m.audience} ${m.channel} ${m.kind} ${m.status}`).sort();

const OWNER = ['owner email owner.call sent', 'owner sms owner.call sent'];
const SARAH = ['staff email staff.sheet sent', 'staff sms staff.sheet sent'];
const client = (kind: string) => [`client email ${kind} skipped`, `client sms ${kind} sent`]; // no email address
const BOOKED = [...client('client.booked'), ...OWNER, ...SARAH];

const TABLE: Record<string, { sends: string[]; prepare?: (x: World) => Promise<unknown> }> = {
  'new-booking': { sends: BOOKED },
  'booking-with-questions': { sends: BOOKED, prepare: ({ db }) => db.update(businesses).set({
    callerQuestions: [{ id: 'pc', label: 'Postcode', question: 'What is your postcode?', required: true, serviceIds: null }] }) },
  'reschedule': { sends: [...client('client.moved'), ...OWNER, ...SARAH], prepare: ({ db, s }) => addBooking(db, s, new Date('2027-01-08T14:00:00Z')) },
  'late-cancel': { sends: OWNER, prepare: ({ db, s }) => addBooking(db, s, new Date('2027-01-05T15:00:00Z')) },
  'faq': { sends: OWNER },
  'message': { sends: OWNER },
  'lead': { sends: OWNER },
  'callback': { sends: OWNER },
  'new-caller': { sends: BOOKED },
  'hang-up-mid-booking': { sends: OWNER },
  'slot-taken': { sends: BOOKED },
  'server-error': { sends: OWNER, prepare: async () => { fail.createBooking = true; } },
  'unknown-number': { sends: [] },
  'forged': { sends: [] },
  'withheld-number': { sends: BOOKED },
  'happy-hang-up': { sends: OWNER },
  'rings-again': { sends: BOOKED },
};

describe('what each call sends', () => {
  it('covers every scenario', () => {
    expect(Object.keys(TABLE)).toEqual(scenarios.filter((s) => !s.outbound).map((s) => s.name));
  });

  it.each(Object.keys(TABLE))('%s', async (name) => {
    const x = await world();
    await TABLE[name].prepare?.(x);
    await play(x, name);
    await tick(x, later(3));
    expect(await sent(x)).toEqual([...TABLE[name].sends].sort());
    await tick(x, later(4));
    expect(await sent(x)).toHaveLength(TABLE[name].sends.length);
  });

  it.each(['new-booking', 'booking-with-questions', 'reschedule', 'lead', 'callback', 'hang-up-mid-booking'])('%s, for a private business: the same messages, saying nothing about why', async (name) => {
    const x = await world();
    await x.db.update(businesses).set({ privateMessages: true });
    await TABLE[name].prepare?.(x);
    await play(x, name);
    await tick(x, later(3));
    expect(await sent(x)).toEqual([...TABLE[name].sends].sort());
    for (const m of await x.db.select().from(messages)) expect(`${m.subject} ${m.text} ${m.html}`).not.toMatch(/colour|lighter|SW4|postcode|bridal|wedding/i);
  });
});

describe('call-backs', () => {
  it('someone who hung up is rung back, and books', async () => {
    const x = await world();
    await play(x, 'hang-up-mid-booking');
    await tick(x, later(3));
    const texts = (await x.db.select().from(messages)).filter((m) => m.channel === 'sms').map((m) => m.text);
    expect(texts.join()).toContain("We'll ring them back.");
    const dialler = { name: 'test', dial: async () => ({ ok: true as const, providerCallId: 'sim-call-back-books' }) };
    await tick(x, later(7), { ...testSenders(), dialler });
    await play(x, 'call-back-books', later(7));
    await tick(x, later(10));

    const [cb] = await x.db.select().from(callbacks);
    const [call] = await x.db.select().from(calls).where(eq(calls.providerCallId, 'sim-call-back-books'));
    expect(cb).toMatchObject({ status: 'done', resultCallId: call.id });
    expect(call).toMatchObject({ direction: 'outbound', outcome: 'booked', fromNumber: '+447700900999' });
    expect(await x.db.select().from(bookings)).toHaveLength(1);
    expect(await sent(x)).toEqual([...OWNER, ...BOOKED].sort());
    expect(await x.db.select().from(callbacks)).toHaveLength(1);
  });

  it('nobody is rung back if they left happy, or rang again and booked', async () => {
    const happy = await world();
    await play(happy, 'happy-hang-up');
    await tick(happy, later(3));
    expect(await happy.db.select().from(callbacks)).toHaveLength(0);

    const again = await world();
    await play(again, 'hang-up-mid-booking');
    await tick(again, later(3));
    await play(again, 'rings-again', later(4));
    await tick(again, later(7));
    expect((await again.db.select().from(callbacks)).map((c) => [c.status, c.reason])).toEqual([['cancelled', 'They rang again']]);
  });
});
