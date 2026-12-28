import { beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import type { Db } from '@/db/client';
import { accessLog, callbacks, calls, clients, inboxItems, messages, type JobSheet } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { addBooking, addCall, seedSalon } from '@/test/fixtures';
import type { SessionUser } from '../access';
import { ForbiddenError, NotFoundError } from '../errors';
import { businessDownload, businessFiles, clientDownload, clientFiles, zipStream, type ExportFile } from './export';
import { fakeStore } from '@/test/store';

const EMMA = '+447700900123', FRIEND = '+447700900888';
const NOW = new Date('2027-01-20T10:00:00Z');
const at = (t: string) => new Date(`${t}:00Z`);
const sheet: JobSheet = { headline: 'Shade lighter please', wants: 'A lighter colour', todo: ['Patch test'], where: null, when: null, details: [{ label: 'Allergies', value: 'Nuts' }], promised: ['A call back'], urgency: 'normal' };
const said = (text: string) => ({ transcript: [{ speaker: 'caller' as const, text }], jobSheet: sheet, summary: sheet.headline });

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>, owner: SessionUser, files: Map<string, Uint8Array>;
const store = fakeStore({ put: async (k: string, d: Uint8Array) => { files.set(k, d); }, get: async (k: string) => files.get(k) ?? null, delete: async () => {} });
beforeEach(async () => {
  files = new Map();
  db = await createTestDb();
  s = await seedSalon(db);
  owner = { id: 'o', role: 'owner', businessId: s.biz.id };
  await db.update(clients).set({ email: 'emma@example.com', address: '4 Oak Lane' }).where(eq(clients.id, s.emma.id));
});
const record = async (callId: string, byte: number) => { await store.put(`${callId}.mp3`, new Uint8Array([byte])); await db.update(calls).set({ recordingPath: `${callId}.mp3` }).where(eq(calls.id, callId)); };
const unzip = async (f: AsyncIterable<ExportFile>) => {
  const z = unzipSync(new Uint8Array(await new Response(zipStream(f)).arrayBuffer()));
  return { names: Object.keys(z).sort(), text: (n: string) => strFromU8(z[n]), bytes: (n: string) => [...z[n]], all: Object.entries(z).filter(([n]) => !n.endsWith('.mp3')).map(([, v]) => strFromU8(v)).join('\n') };
};
const hers = async () => unzip(await clientFiles(db, store, owner, s.biz.id, s.emma.id));
const everything = async () => unzip(await businessFiles(db, store, owner, s.biz.id));

async function history() {
  const call = await addCall(db, s.biz.id, s.emma.id, { ...said('My own words'), startedAt: at('2027-01-04T10:00') });
  const booking = await addBooking(db, s, at('2027-01-12T10:00'), { callId: call.id, clientNotes: 'Sore scalp', callerAnswers: { Allergies: 'Nuts' }, ownerNotes: 'Prefers mornings' });
  await record(call.id, 7);
  await db.insert(messages).values({ businessId: s.biz.id, key: 'k', groupKey: 'g', audience: 'client', channel: 'sms', kind: 'client.booked', bookingId: booking.id, dueAt: NOW, status: 'sent', to: EMMA, text: 'You are booked in' });
  await db.insert(inboxItems).values({ businessId: s.biz.id, callId: call.id, clientId: s.emma.id, kind: 'message', body: 'Asked about parking' });
  await db.insert(callbacks).values({ businessId: s.biz.id, callId: call.id, clientId: s.emma.id, phone: EMMA, dueAt: NOW, status: 'done' });
  return { call, booking };
}

describe('one client', () => {
  it('holds everything we have about them', async () => {
    await history();
    const z = await hers();
    expect(z.names).toEqual(['data.json', 'recordings/2027-01-04-1000.mp3', 'summary.html']);
    expect(z.bytes('recordings/2027-01-04-1000.mp3')).toEqual([7]);
    for (const name of ['data.json', 'summary.html']) {
      for (const text of ['Emma Clarke', 'emma@example.com', '4 Oak Lane', 'Cut &', 'Sarah', 'Sore scalp', 'Nuts', 'Prefers mornings', 'My own words', 'A lighter colour', 'You are booked in', 'Asked about parking']) {
        expect(z.text(name), `${name}: ${text}`).toContain(text);
      }
    }
    expect(JSON.parse(z.text('data.json'))).toMatchObject({ client: { name: 'Emma Clarke' }, bookings: [{ service: 'Cut & colour' }], calls: [{ minutes: '3:12' }], callBacks: [{ status: 'done' }] });
  });

  it('gives away nobody else', async () => {
    const { booking } = await history();
    const [bob] = await db.insert(clients).values({ businessId: s.biz.id, name: 'Bob', phone: FRIEND }).returning();
    const friend = await addCall(db, s.biz.id, null, { ...said('Friend speaking'), fromNumber: FRIEND, startedAt: at('2027-01-06T10:00'), outcome: 'rescheduled', actions: [{ kind: 'rescheduled', bookingId: booking.id }] });
    const borrowed = await addCall(db, s.biz.id, bob.id, { ...said('Bob on her phone'), startedAt: at('2027-01-07T10:00') });
    for (const c of [friend, borrowed]) await record(c.id, 9);
    const z = await hers();
    expect(z.names).toEqual(['data.json', 'recordings/2027-01-04-1000.mp3', 'summary.html']);
    for (const text of ['Friend speaking', 'Bob', '7700900888', '7700 900888']) expect(z.all).not.toContain(text);
    expect(JSON.parse(z.text('data.json')).calls).toHaveLength(3);
    expect(z.text('summary.html')).toContain('Someone else rang about their booking');
  });

  it('a recording that is missing is left out, and the rest still downloads', async () => {
    await history();
    files.clear();
    expect((await hers()).names).toEqual(['data.json', 'summary.html']);
  });

  it('is safe to open', async () => {
    await db.update(clients).set({ name: '<script>x</script>', address: '"><img src=x onerror=y>' });
    const page = (await hers()).text('summary.html');
    expect(page).not.toMatch(/<script|<img/);
    expect(page).toContain('&lt;script&gt;');
  });
});

describe('the whole business', () => {
  it('has a list of clients, bookings and calls, and every recording', async () => {
    await history();
    const same = await addCall(db, s.biz.id, null, { fromNumber: 'withheld', startedAt: at('2027-01-04T10:00') });
    await record(same.id, 8);
    const other = await seedSalon(db, 'other');
    await db.update(clients).set({ name: 'Zoe Other' }).where(eq(clients.id, other.emma.id));
    const z = await everything();
    expect(z.names).toEqual(['bookings.csv', 'calls.csv', 'clients.csv', 'data.json', 'recordings/2027-01-04-1000-2.mp3', 'recordings/2027-01-04-1000.mp3']);
    expect(z.text('clients.csv').split('\r\n')[1]).toBe('Emma Clarke,07700 900123,emma@example.com,4 Oak Lane,');
    expect(z.text('bookings.csv')).toContain('Emma Clarke');
    expect(z.text('calls.csv')).toContain('Shade lighter please');
    expect(z.all).toContain('My own words');
    expect(z.all).not.toContain('Zoe Other');
    expect(z.all).not.toContain('passwordHash');
  });

  it('is safe to open in a spreadsheet', async () => {
    await db.update(clients).set({ name: '=HYPERLINK(1)', address: '@a, "b"\nc', email: '-1' });
    const csv = (await everything()).text('clients.csv');
    expect(csv).toContain("'=HYPERLINK(1),07700 900123,'-1,\"'@a, \"\"b\"\"\nc\"");
  });
});

it('never holds more than one recording at a time', async () => {
  const read: number[] = [];
  async function* some(): AsyncGenerator<ExportFile> {
    for (const n of [1, 2, 3]) yield { name: `${n}.mp3`, data: async () => { read.push(n); return new Uint8Array(1000).fill(n); } };
  }
  const reader = zipStream(some()).getReader();
  let got = 0;
  while (got < 1000) got += (await reader.read()).value!.length;
  await new Promise((r) => setTimeout(r, 20));
  expect(read).toEqual([1]);
  while (!(await reader.read()).done);
  expect(read).toEqual([1, 2, 3]);
});

describe('who may download', () => {
  const log = () => db.select().from(accessLog);
  it('staff, strangers and other businesses get nothing', async () => {
    const staff: SessionUser = { id: 's', role: 'staff', businessId: s.biz.id };
    const other = await seedSalon(db, 'other');
    await expect(clientFiles(db, store, staff, s.biz.id, s.emma.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(clientFiles(db, store, owner, s.biz.id, other.emma.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(businessFiles(db, store, owner, other.biz.id)).rejects.toBeInstanceOf(NotFoundError);
    for (const user of [null, staff]) {
      expect((await clientDownload(db, store, user, s.emma.id, NOW)).status).toBe(404);
      expect((await businessDownload(db, store, user, s.biz.id, NOW)).status).toBe(404);
    }
    expect((await clientDownload(db, store, owner, other.emma.id, NOW)).status).toBe(404);
    expect((await clientDownload(db, store, owner, 'nonsense', NOW)).status).toBe(404);
    expect((await businessDownload(db, store, owner, other.biz.id, NOW)).status).toBe(404);
    expect((await businessDownload(db, store, { id: 'f', role: 'founder', businessId: null }, crypto.randomUUID(), NOW)).status).toBe(404);
    expect(await log()).toHaveLength(0);
  });

  it('the owner gets a zip with no name in its file name, and it is recorded', async () => {
    const r = await clientDownload(db, store, owner, s.emma.id, NOW);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="client-data-2027-01-20.zip"');
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    expect((await log()).map((x) => x.action)).toEqual(['client.downloaded']);
    expect(Object.keys(unzipSync(new Uint8Array(await r.arrayBuffer())))).toContain('summary.html');
    expect((await businessDownload(db, store, owner, s.biz.id, NOW)).headers.get('content-disposition')).toBe('attachment; filename="business-data-2027-01-20.zip"');
    expect((await log()).map((x) => x.action)).toEqual(['client.downloaded', 'business.downloaded']);
  });

  it('a file that cannot be read stops the download rather than handing over half of it as whole', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    async function* bad(): AsyncGenerator<ExportFile> { yield { name: 'a', data: async () => { throw new Error('gone'); } }; }
    await expect(new Response(zipStream(bad())).arrayBuffer()).rejects.toThrow('gone');
  });
});
