import { describe, it, expect, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { seedSalon, addBooking } from '@/test/fixtures';
import { bookings, businesses, calls, clients, inboxItems } from '@/db/schema';
import { BasicJobSheetWriter } from '@/core/voice/job-sheet';
import type { RecordingStore } from '@/core/voice/recordings';
import { handleVoice } from './vapi';
import { playScenario, type Scenario } from './sim';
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

const NUMBER = '+441632960001';
const SECRET = 'test-secret';
const NOW = new Date('2027-01-04T08:00:00Z'); // a Monday

afterEach(() => { vi.unstubAllEnvs(); fail.createBooking = false; });

const byName = (name: string): Scenario => {
  const s = scenarios.find((x) => x.name === name);
  if (!s) throw new Error(`no scenario ${name}`);
  return s;
};

async function play(name: string, prepare?: (x: Awaited<ReturnType<typeof world>>) => Promise<void>,
  onHook?: (hook: string, x: Awaited<ReturnType<typeof world>>) => Promise<void>) {
  const x = await world();
  await prepare?.(x);
  const deferred: Promise<void>[] = [];
  const store: RecordingStore = fakeStore({ put: async () => {}, get: async () => null, delete: async () => {} });
  const deps = { db: x.db, now: () => NOW, writer: new BasicJobSheetWriter(), store,
    fetchFn: (async () => new Response(new Uint8Array([1]))) as typeof fetch, defer: (fn: () => Promise<void>) => { deferred.push(fn()); } };
  const send = (body: unknown, secret: string) => handleVoice(new Request('https://app.test/api/voice/vapi', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-vapi-secret': secret }, body: JSON.stringify(body),
  }), deps);
  const played = await playScenario(byName(name), send, { providerCallId: `sim-${name}`, to: NUMBER, secret: SECRET, startedAt: NOW,
    onHook: (h) => onHook?.(h, x) ?? Promise.resolve() });
  await Promise.all(deferred);
  const [call] = await x.db.select().from(calls);
  const results = played.flatMap((p) => (p.body as { results?: { result?: string; error?: string }[] } | null)?.results ?? []);
  return { ...x, played, call, results };
}

async function world() {
  vi.stubEnv('VAPI_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('PUBLIC_BASE_URL', 'https://app.test');
  const db = await createTestDb();
  const s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: NUMBER }).where(eq(businesses.id, s.biz.id));
  return { db, s };
}

const inbox = (x: { db: Awaited<ReturnType<typeof createTestDb>> }) => x.db.select().from(inboxItems);

describe('simulated calls', () => {
  it('has a scenario for every call type', () => {
    expect(scenarios.map((s) => s.name)).toEqual([
      'new-booking', 'booking-with-questions', 'reschedule', 'late-cancel', 'faq', 'message', 'lead', 'callback',
      'new-caller', 'hang-up-mid-booking', 'slot-taken', 'server-error', 'unknown-number', 'forged', 'withheld-number',
      'happy-hang-up', 'rings-again', 'call-back-books',
    ]);
  });

  it('new-booking: books Sarah and writes a job sheet', async () => {
    const r = await play('new-booking');
    const bs = await r.db.select().from(bookings);
    expect(bs).toHaveLength(1);
    expect(bs[0]).toMatchObject({ staffId: r.s.sarah.id, callId: r.call.id });
    expect(r.call.outcome).toBe('booked');
    expect(r.call.summaryStatus).toBe('done');
    expect(r.call.jobSheet?.headline).toContain('Cut & colour');
  });

  it('booking-with-questions: asks for the postcode before booking', async () => {
    const r = await play('booking-with-questions', async ({ db, s }) => {
      await db.update(businesses).set({ callerQuestions: [{ id: 'pc', label: 'Postcode', question: 'What is your postcode?', required: true, serviceIds: null }] })
        .where(eq(businesses.id, s.biz.id));
    });
    expect(r.results.some((x) => x.error === 'Missing: Postcode')).toBe(true);
    const [b] = await r.db.select().from(bookings);
    expect(b.callerAnswers.Postcode).toBe('SW4 7QR');
    expect(r.call.jobSheet?.details).toContainEqual(expect.objectContaining({ label: 'Postcode', value: 'SW4 7QR' }));
  });

  it('reschedule: Emma moves her booking', async () => {
    let id = '';
    const r = await play('reschedule', async ({ db, s }) => { id = (await addBooking(db, s, new Date('2027-01-07T10:00:00Z'))).id; });
    const [b] = await r.db.select().from(bookings).where(eq(bookings.id, id));
    expect(b.startsAt.toISOString()).not.toBe('2027-01-07T10:00:00.000Z');
    expect(b.status).toBe('booked');
    expect(r.call.outcome).toBe('rescheduled');
  });

  it('late-cancel: refuses inside the notice period, then takes a message', async () => {
    let id = '';
    const r = await play('late-cancel', async ({ db, s }) => { id = (await addBooking(db, s, new Date('2027-01-04T15:00:00Z'))).id; });
    const [b] = await r.db.select().from(bookings).where(eq(bookings.id, id));
    expect(b.status).toBe('booked');
    expect(r.call.outcome).toBe('message');
    expect(await inbox(r)).toHaveLength(1);
  });

  it('faq: no tools, no inbox item', async () => {
    const r = await play('faq');
    expect(r.call.outcome).toBe('faq');
    expect(r.call.transcript?.length ?? 0).toBeGreaterThan(2);
    expect(await inbox(r)).toHaveLength(0);
  });

  it('message: saves a message for the owner', async () => {
    const r = await play('message');
    const items = await inbox(r);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'message', callId: r.call.id });
    expect(r.call.outcome).toBe('message');
  });

  it('lead: saves the lead with its answers', async () => {
    const r = await play('lead');
    const [item] = await inbox(r);
    expect(item.kind).toBe('lead');
    expect(item.data).toMatchObject({ Budget: '£200' });
    expect(r.call.outcome).toBe('lead');
  });

  it('callback: saves the best time to call back', async () => {
    const r = await play('callback');
    const [item] = await inbox(r);
    expect(item.kind).toBe('callback');
    expect(item.data.bestTime).toBeTruthy();
    expect(r.call.outcome).toBe('callback_requested');
  });

  it('new-caller: creates the client and links them to the call', async () => {
    const r = await play('new-caller');
    const [c] = await r.db.select().from(clients).where(eq(clients.phone, '+447700900777'));
    expect(c.name).toBe('Priya Shah');
    expect(r.call.clientId).toBe(c.id);
    expect(r.call.outcome).toBe('booked');
  });

  it('hang-up-mid-booking: abandoned, nothing booked', async () => {
    const r = await play('hang-up-mid-booking');
    expect(r.call.outcome).toBe('abandoned');
    expect(await r.db.select().from(bookings)).toHaveLength(0);
  });

  it('slot-taken: offers another time when someone books first', async () => {
    const r = await play('slot-taken', undefined, async (hook, { db, s }) => {
      if (hook === 'owner-books-first-slot') await addBooking(db, s, new Date('2027-01-05T09:00:00Z'), { source: 'owner' });
    });
    expect(r.results.some((x) => x.error?.includes('just been taken'))).toBe(true);
    const mine = (await r.db.select().from(bookings)).filter((b) => b.callId === r.call.id);
    expect(mine).toHaveLength(1);
    expect(r.call.outcome).toBe('booked');
  });

  it('server-error: apologises, and the owner gets a follow-up', async () => {
    fail.createBooking = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await play('server-error');
    expect(r.played.every((p) => p.status === 200)).toBe(true);
    expect(r.results.some((x) => x.error?.includes('something went wrong'))).toBe(true);
    expect(r.call.outcome).toBe('message');
    const items = await inbox(r);
    expect(items).toHaveLength(1);
    expect(items[0].callId).toBe(r.call.id);
  });

  it('unknown-number: not set up, nothing stored', async () => {
    const r = await play('unknown-number');
    expect(r.played[0].body).toEqual({ error: 'This number is not set up.' });
    expect(await r.db.select().from(calls)).toHaveLength(0);
  });

  it('forged: refused, nothing stored', async () => {
    const r = await play('forged');
    expect(r.played.every((p) => p.status === 401)).toBe(true);
    expect(await r.db.select().from(calls)).toHaveLength(0);
    expect(await r.db.select().from(bookings)).toHaveLength(0);
  });

  it('withheld-number: asks for a number, then books', async () => {
    const r = await play('withheld-number');
    expect(r.call.fromNumber).toBe('withheld');
    expect(r.results.some((x) => x.error === 'I need a valid UK phone number.')).toBe(true);
    const [c] = await r.db.select().from(clients).where(eq(clients.phone, '+447700900456'));
    expect(c).toBeTruthy();
    expect(await r.db.select().from(bookings)).toHaveLength(1);
  });
});
