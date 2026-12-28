import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { accessLog, businesses, calls, clients, inboxItems, messages } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { findText } from '@/test/find-text';
import { addBooking, addCall, seedSalon } from '@/test/fixtures';
import { usedSeconds } from '../billing/usage';
import { addDays, localDateTime } from '../time';
import { cleanUpIfDue, runCleanUp } from './retention';
import { fakeStore } from '@/test/store';

const TODAY = '2028-02-10', NOW = new Date(`${TODAY}T03:00:00Z`);
const UNKNOWN = '+447700900777';
/** One minute to midnight, that many days ago: the last moment of the day it was. */
const daysAgo = (n: number) => localDateTime(addDays(TODAY, -n), 23 * 60 + 59);

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>, files: Set<string>;
const store = fakeStore({ put: async (k: string) => { files.add(k); }, get: async () => null, delete: async (k: string) => { if (k === broken) throw new Error('disk'); files.delete(k); } });
let broken: string | null;
beforeEach(async () => {
  [files, broken] = [new Set(), null];
  db = await createTestDb();
  s = await seedSalon(db);
  await addBooking(db, s, daysAgo(700)); // Emma is a client
});
const recorded = async (startedAt: Date, opts: Partial<typeof calls.$inferInsert> = {}, biz = s.biz.id) => {
  const id = crypto.randomUUID();
  files.add(`${id}.mp3`);
  return addCall(db, biz, opts.clientId ?? null, { id, startedAt, fromNumber: UNKNOWN, recordingPath: `${id}.mp3`, ...opts });
};
const callRow = async (id: string) => (await db.select().from(calls).where(eq(calls.id, id)))[0];

describe('recordings', () => {
  it.each([[90, 89, true], [90, 90, true], [90, 91, false], [30, 30, true], [30, 31, false], [365, 365, true]])('kept for %i days: one %i days old is still there: %s', async (days, age, kept) => {
    await db.update(businesses).set({ recordingDays: days });
    const c = await recorded(daysAgo(age), { transcript: [{ speaker: 'caller', text: 'Hello' }] });
    expect((await runCleanUp(db, store, NOW)).recordings).toBe(kept ? 0 : 1);
    expect(files.has(`${c.id}.mp3`)).toBe(kept);
    expect(await callRow(c.id)).toMatchObject({ recordingPath: kept ? `${c.id}.mp3` : null, transcript: [{ text: 'Hello' }] });
  });

  it('forgets where a recording was if it was never copied', async () => {
    const c = await addCall(db, s.biz.id, s.emma.id, { startedAt: daysAgo(91), recordingUrl: 'https://rec.test/1' });
    await runCleanUp(db, store, NOW);
    expect((await callRow(c.id)).recordingUrl).toBeNull();
    expect((await runCleanUp(db, store, NOW)).recordings).toBe(0);
  });
});

describe('callers who never became clients', () => {
  it('go after 12 months, but still count towards the bill', async () => {
    const gone = await recorded(localDateTime('2027-02-09', 600), { summary: 'Wanted a quote' });
    const kept = await recorded(localDateTime('2027-02-10', 600), { fromNumber: '+447700900778' });
    await db.insert(inboxItems).values({ businessId: s.biz.id, callId: gone.id, kind: 'lead', body: 'Wants a quote', data: {} });
    const month = { startsOn: '2027-02-01', endsOn: '2027-03-01' }, before = await usedSeconds(db, s.biz.id, month);
    expect(await runCleanUp(db, store, NOW)).toMatchObject({ callers: 1 });
    expect(await findText(db, '7700900777')).toEqual([]);
    expect(await db.select().from(inboxItems)).toHaveLength(0);
    expect((await callRow(kept.id)).fromNumber).toBe('+447700900778');
    expect(await usedSeconds(db, s.biz.id, month)).toBe(before);
    expect((await runCleanUp(db, store, NOW)).callers).toBe(0);
  });

  it('stay if they are a client, or have become one', async () => {
    const linked = await recorded(daysAgo(800), { clientId: s.emma.id, summary: 'Hers' });
    const earlier = await recorded(daysAgo(900), { fromNumber: s.emma.phone, summary: 'Before she was a client' });
    const other = await seedSalon(db, 'other');
    await db.insert(clients).values({ businessId: other.biz.id, name: 'Una', phone: UNKNOWN });
    const elsewhere = await recorded(daysAgo(900)); // a client of another business, not of this one
    expect((await runCleanUp(db, store, NOW)).callers).toBe(1);
    expect([(await callRow(linked.id)).summary, (await callRow(earlier.id)).summary, (await callRow(elsewhere.id)).summary]).toEqual(['Hers', 'Before she was a client', null]);
  });

  it('go even if they left a message, which gave them a client record', async () => {
    const long = localDateTime('2027-02-09', 600), recent = localDateTime('2027-02-11', 600);
    const add = async (name: string, phone: string, last: Date) => {
      const [c] = await db.insert(clients).values({ businessId: s.biz.id, name, phone, createdAt: long }).returning();
      for (const startedAt of [long, last]) {
        const call = await recorded(startedAt, { clientId: c.id, fromNumber: phone, summary: `${name} asked about perms` });
        await db.insert(inboxItems).values({ businessId: s.biz.id, callId: call.id, clientId: c.id, kind: 'message', body: `${name} asked`, data: {} });
      }
      return c;
    };
    await add('Vera', UNKNOWN, long);
    await add('Wendy', '+447700900778', recent);
    expect(await runCleanUp(db, store, NOW)).toMatchObject({ callers: 3, clients: 1 });
    expect([...(await findText(db, 'Vera')), ...(await findText(db, '7700900777'))]).toEqual([]);
    const left = await db.select().from(calls).where(eq(calls.fromNumber, '+447700900778'));
    expect(left.map((c) => c.startedAt)).toEqual([recent]); // the old call goes; the recent one, and who it was, stay
    expect((await db.select().from(clients).where(eq(clients.businessId, s.biz.id))).map((c) => c.name).sort()).toEqual(['Emma Clarke', 'Wendy']);
  });

  it('finishes a deletion that was interrupted', async () => {
    const c = await recorded(daysAgo(5), { erasedAt: daysAgo(1), clientId: s.emma.id, summary: 'Half gone' });
    await runCleanUp(db, store, NOW);
    expect(await callRow(c.id)).toMatchObject({ fromNumber: 'deleted', summary: null, clientId: null });
    expect(files.size).toBe(0);
  });
});

it('message wording goes after 90 days, leaving the date and type', async () => {
  const booking = await addBooking(db, s, daysAgo(200));
  const add = (key: string, when: Date, status: 'sent' | 'queued' = 'sent') => db.insert(messages).values({
    businessId: s.biz.id, key, groupKey: key, audience: 'client', channel: 'sms', kind: 'client.booked', bookingId: booking.id, dueAt: when, sentAt: status === 'sent' ? when : null, status,
    to: '+447700900123', subject: 'x', text: 'Hi Emma', html: 'Hi', data: { startsAt: 'x' },
  });
  await add('old', daysAgo(91)); await add('new', daysAgo(90)); await add('waiting', daysAgo(91), 'queued');
  expect((await runCleanUp(db, store, NOW)).messages).toBe(1);
  const byKey = new Map((await db.select().from(messages)).map((m) => [m.key, m]));
  expect(byKey.get('old')).toMatchObject({ to: null, subject: null, text: null, html: null, data: {}, kind: 'client.booked', status: 'sent', sentAt: daysAgo(91), bookingId: booking.id });
  expect(byKey.get('new')!.text).toBe('Hi Emma');
  expect(byKey.get('waiting')!.text).toBe('Hi Emma');
  expect((await runCleanUp(db, store, NOW)).messages).toBe(0);
});

it('the access record goes after 12 months', async () => {
  const at = (d: string) => ({ businessId: s.biz.id, userName: 'Olive', action: 'client.opened', createdAt: localDateTime(d) });
  await db.insert(accessLog).values([at('2027-02-09'), at('2027-02-10')]);
  expect((await runCleanUp(db, store, NOW)).log).toBe(1);
  expect(await db.select().from(accessLog)).toHaveLength(1);
});

it('runs once a night, even with two runs at once', async () => {
  const old = () => recorded(daysAgo(91), { clientId: s.emma.id });
  await old();
  expect(await cleanUpIfDue(db, store, new Date(`${TODAY}T02:59:00Z`))).toBe(0);
  expect((await Promise.all([cleanUpIfDue(db, store, NOW), cleanUpIfDue(db, store, NOW)])).sort()).toEqual([0, 1]);
  await old();
  expect(await cleanUpIfDue(db, store, new Date(`${TODAY}T23:00:00Z`))).toBe(0);
  expect(await cleanUpIfDue(db, store, new Date('2028-02-11T09:00:00Z'))).toBe(1);
  await old();
  expect(await cleanUpIfDue(db, store, new Date('2028-07-01T01:59:00Z'))).toBe(0); // 02:59 in summer
  expect(await cleanUpIfDue(db, store, new Date('2028-07-01T02:00:00Z'))).toBe(1);
});

it('one thing that cannot be removed does not stop the rest, and is tried again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const [a, b, c] = [await recorded(daysAgo(400)), await recorded(daysAgo(91), { clientId: s.emma.id }), await recorded(daysAgo(92), { clientId: s.emma.id })];
  broken = `${c.id}.mp3`;
  expect(await runCleanUp(db, store, NOW)).toMatchObject({ recordings: 2 });
  expect([...files]).toEqual([broken]);
  expect((await callRow(c.id)).recordingPath).toBe(broken);
  expect([(await callRow(a.id)).fromNumber, (await callRow(b.id)).recordingPath]).toEqual(['deleted', null]);
  broken = null;
  await runCleanUp(db, store, NOW);
  expect(files.size).toBe(0);
});
