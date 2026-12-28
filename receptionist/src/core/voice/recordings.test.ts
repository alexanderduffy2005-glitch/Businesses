import { describe, it, expect } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestDb } from '@/test/db';
import { seedSalon, addCall } from '@/test/fixtures';
import { calls } from '@/db/schema';
import { LocalRecordingStore, copyRecording, recordingFor, retryMissingRecordings } from './recordings';
import { eq } from 'drizzle-orm';
import type { SessionUser } from '../access';

const store = async () => new LocalRecordingStore(await mkdtemp(path.join(tmpdir(), 'rec-')));

describe('recordings', () => {
  it('copies the recording into our store', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const c = await addCall(db, s.biz.id, null);
    const st = await store();
    const fetchFn = (async () => new Response(new Uint8Array([1, 2, 3]))) as typeof fetch;
    expect(await copyRecording(db, c.id, 'https://storage.vapi.test/a.mp3', st, fetchFn)).toBe(true);
    expect((await db.select().from(calls))[0].recordingPath).toBe(`${c.id}.mp3`);
    expect(Array.from((await st.get(`${c.id}.mp3`))!)).toEqual([1, 2, 3]);
  });

  it('leaves the call alone when the download fails', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const c = await addCall(db, s.biz.id, null);
    const fetchFn = (async () => new Response('no', { status: 500 })) as typeof fetch;
    expect(await copyRecording(db, c.id, 'https://storage.vapi.test/a.mp3', await store(), fetchFn)).toBe(false);
    expect((await db.select().from(calls))[0].recordingPath).toBeNull();
  });

  it('refuses keys that could escape the folder', async () => {
    const st = await store();
    await expect(st.put('../x', new Uint8Array([1]))).rejects.toThrow();
    expect(await st.get('../x')).toBeNull();
  });

  it('serves a recording only to owners of that business and the founder', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db, 'a');
    const other = await seedSalon(db, 'b');
    const c = await addCall(db, s.biz.id, null);
    const st = await store();
    await copyRecording(db, c.id, 'https://x.test/a.mp3', st, (async () => new Response(new Uint8Array([9]))) as typeof fetch);
    const as = (role: SessionUser['role'], businessId: string | null): SessionUser => ({ id: 'u', role, businessId });
    expect(await recordingFor(db, as('owner', s.biz.id), c.id, st)).not.toBeNull();
    expect(await recordingFor(db, as('founder', null), c.id, st)).not.toBeNull();
    expect(await recordingFor(db, as('staff', s.biz.id), c.id, st)).toBeNull();
    expect(await recordingFor(db, as('owner', other.biz.id), c.id, st)).toBeNull();
    expect(await recordingFor(db, as('owner', s.biz.id), 'not-a-uuid', st)).toBeNull();
  });

  it('copies recordings that were missed, from the address kept on the call', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const c = await addCall(db, s.biz.id, null, { recordingUrl: 'https://r.test/a.mp3' });
    await addCall(db, s.biz.id, null, { recordingUrl: null });
    const put: string[] = [];
    const store = { put: async (k: string) => { put.push(k); }, get: async () => null, delete: async () => {} };
    const ok = (async () => new Response(new Uint8Array([1]))) as unknown as typeof fetch;
    expect(await retryMissingRecordings(db, store, ok)).toBe(1);
    expect(put).toEqual([`${c.id}.mp3`]);
    expect((await db.select().from(calls).where(eq(calls.id, c.id)))[0].recordingPath).toBe(`${c.id}.mp3`);
    expect(await retryMissingRecordings(db, store, ok)).toBe(0);
  });
});

describe('recordings that will not download', () => {
  /** Never answers, but stops when told to, as a real download does. */
  const hangs = ((_: string, init?: RequestInit) => new Promise((_ok, no) => {
    init?.signal?.addEventListener('abort', () => no(new Error('timed out')));
  })) as unknown as typeof fetch;

  it('are given up on, tried last next time, and dropped after three days', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const now = new Date('2027-01-04T10:00:00Z');
    const dead = await addCall(db, s.biz.id, null, { recordingUrl: 'https://r.test/dead.mp3', startedAt: new Date('2027-01-04T09:30:00Z') });
    const good = await addCall(db, s.biz.id, null, { recordingUrl: 'https://r.test/good.mp3', startedAt: new Date('2027-01-04T09:00:00Z') });
    const st = { put: async () => {}, get: async () => null, delete: async () => {} };
    const tried: string[] = [];
    const fetchFn = ((u: string, init?: RequestInit) => { tried.push(u); return u.includes('dead') ? hangs(u, init) : Promise.resolve(new Response(new Uint8Array([1]))); }) as typeof fetch;
    const opts = { now, timeoutMs: 20, budgetMs: 10 };
    expect(await retryMissingRecordings(db, st, fetchFn, opts)).toBe(0); // the dead one used up the time
    expect(await retryMissingRecordings(db, st, fetchFn, opts)).toBe(1);
    expect((await db.select().from(calls).where(eq(calls.id, good.id)))[0].recordingPath).toBe(`${good.id}.mp3`);
    expect((await db.select().from(calls).where(eq(calls.id, dead.id)))[0].recordingPath).toBeNull();
    tried.length = 0;
    await retryMissingRecordings(db, st, fetchFn, { ...opts, now: new Date('2027-01-07T09:31:00Z') });
    expect(tried).toEqual([]);
  });
});
