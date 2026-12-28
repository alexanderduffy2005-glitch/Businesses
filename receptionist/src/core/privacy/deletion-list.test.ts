import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { bookings, businesses, callbacks, calls, clients, messages, outbox } from '@/db/schema';
import { copyDb, createTestDb } from '@/test/db';
import { findText } from '@/test/find-text';
import { addBooking, addCall, seedSalon } from '@/test/fixtures';
import { fakeStore } from '@/test/store';
import type { SessionUser } from '../access';
import { applyAfterRestore, listDeletions, noteDeletion } from './deletion-list';
import { eraseCaller, eraseClient } from './erase';
import { runCleanUp } from './retention';

const NOW = new Date('2027-01-20T10:00:00Z');
const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
const at = (t: string) => new Date(`${t}:00Z`);

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>, owner: SessionUser, files: Map<string, Uint8Array>, store: ReturnType<typeof fakeStore>;
beforeEach(async () => {
  db = await createTestDb();
  s = await seedSalon(db);
  owner = { id: 'o', role: 'owner', businessId: s.biz.id };
  files = new Map();
  store = fakeStore({}, files);
});
const erase = (st = store) => eraseClient(db, st, owner, s.biz.id, s.emma.id, 'Emma Clarke', NOW);
const withCall = () => addCall(db, s.biz.id, s.emma.id, { startedAt: at('2027-01-05T10:00'), transcript: [{ speaker: 'caller', text: 'It is Emma' }] });

describe('people deleted after a backup', () => {
  it('someone deleted after the backup goes again when it is restored', async () => {
    await withCall();
    await addBooking(db, s, at('2027-01-12T10:00'));
    const back = await copyDb(db);
    await erase();
    expect(await findText(back, 'Emma')).not.toEqual([]);
    expect(await applyAfterRestore(back, store, NOW)).toMatchObject({ people: 1, businesses: 0 });
    expect(await findText(back, 'Emma')).toEqual([]);
    expect(await back.select().from(calls)).toHaveLength(1); // the bill still adds up
  });
  it('a caller who was never a client goes too', async () => {
    const call = await addCall(db, s.biz.id, null, { fromNumber: '+447700900888', transcript: [{ speaker: 'caller', text: 'This is Zebedee' }] });
    const back = await copyDb(db);
    await eraseCaller(db, store, owner, s.biz.id, call.id, 'delete', NOW);
    expect(await applyAfterRestore(back, store, NOW)).toMatchObject({ people: 1 });
    expect([...await findText(back, 'Zebedee'), ...await findText(back, '7700900888')]).toEqual([]);
  });
  it('a booking they had cancelled since does not come back as a real one', async () => {
    const b = await addBooking(db, s, at('2027-01-25T10:00'));
    const back = await copyDb(db);
    await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, b.id));
    await erase();
    await applyAfterRestore(back, store, NOW);
    expect(await back.select().from(bookings)).toMatchObject([{ status: 'cancelled' }]);
  });
  it('a business removed after the backup goes again', async () => {
    await db.update(businesses).set({ closedAt: at('2026-12-01T10:00') });
    const back = await copyDb(db);
    expect((await runCleanUp(db, store, NOW)).businesses).toBe(1);
    expect(await applyAfterRestore(back, store, NOW)).toMatchObject({ businesses: 1 });
    expect(await back.select().from(businesses)).toEqual([]);
  });
});

describe('what was waiting in the backup', () => {
  it('messages are stopped, because they have probably gone; so are call-backs, and events not yet turned into messages', async () => {
    const booking = await addBooking(db, s, at('2027-01-25T10:00'));
    const m = { businessId: s.biz.id, groupKey: 'g', audience: 'client' as const, channel: 'sms' as const, kind: 'client.booked', bookingId: booking.id, dueAt: NOW };
    await db.insert(messages).values([{ ...m, key: 'a' }, { ...m, key: 'b', status: 'sending', claimedAt: NOW }, { ...m, key: 'c', status: 'sent', sentAt: NOW }]);
    const call = await withCall();
    await db.insert(callbacks).values({ businessId: s.biz.id, callId: call.id, phone: '+447700900123', dueAt: NOW });
    await db.insert(outbox).values({ businessId: s.biz.id, kind: 'booking.created', payload: { bookingId: booking.id } });
    expect(await applyAfterRestore(db, store, NOW)).toEqual({ people: 0, businesses: 0, messagesStopped: 2, callBacksStopped: 1 });
    expect((await db.select().from(messages).orderBy(messages.key)).map((x) => [x.status, x.error])).toEqual([
      ['skipped', 'Restored from a backup'], ['skipped', 'Restored from a backup'], ['sent', null]]);
    expect(await db.select().from(callbacks)).toMatchObject([{ status: 'cancelled', reason: 'Restored from a backup' }]);
    expect((await db.select().from(outbox)).every((o) => o.processedAt)).toBe(true);
  });
  it('running it twice does no harm', async () => {
    await withCall();
    const back = await copyDb(db);
    await erase();
    await applyAfterRestore(back, store, NOW);
    expect(await applyAfterRestore(back, store, NOW)).toEqual({ people: 0, businesses: 0, messagesStopped: 0, callBacksStopped: 0 });
    expect(files.size).toBe(1); // and adds nothing to the list
  });
});

describe('the list', () => {
  it('nothing is deleted if it cannot be written', async () => {
    const call = await addCall(db, s.biz.id, null, { fromNumber: '+447700900888' });
    const broken = fakeStore({ put: async () => { throw new Error('storage is down'); } });
    await expect(erase(broken)).rejects.toThrow('storage is down');
    await expect(eraseCaller(db, broken, owner, s.biz.id, call.id, 'delete', NOW)).rejects.toThrow('storage is down');
    expect(await db.select().from(clients).where(eq(clients.id, s.emma.id))).toHaveLength(1);
    expect((await db.select().from(calls)).every((c) => !c.erasedAt)).toBe(true);
  });
  it('holds no names or numbers, and is cleared after 14 days', async () => {
    const call = await withCall();
    await erase();
    expect([...files.keys()]).toEqual([expect.stringMatching(new RegExp(`^deleted-${NOW.getTime()}-[0-9a-f-]{36}\\.json$`))]);
    expect(JSON.parse(new TextDecoder().decode([...files.values()][0]))).toEqual({ at: NOW.toISOString(), businessId: s.biz.id, callIds: [call.id], clientId: s.emma.id });
    await runCleanUp(db, store, later(13));
    expect(await listDeletions(store)).toHaveLength(1);
    await runCleanUp(db, store, later(15));
    expect(await listDeletions(store)).toEqual([]);
  });
  it('an entry that cannot be read stops everything, rather than being missed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await noteDeletion(store, { at: NOW.toISOString(), businessId: s.biz.id, callIds: [] });
    files.set(`deleted-${NOW.getTime()}-x.json`, new TextEncoder().encode('{'));
    await expect(applyAfterRestore(db, store, NOW)).rejects.toThrow('could not be read');
  });
});
