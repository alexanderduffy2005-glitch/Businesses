import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { messages } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { addCall, seedSalon } from '@/test/fixtures';

const get = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('@/db', () => ({ getDb: async () => { if (!get.db) throw new Error('DATABASE_URL is not set'); return get.db; } }));
import { GET } from '@/app/api/health/route';
import { findProblems, health, lastRun, noteRun } from './health';

const NOW = new Date('2027-01-04T10:00:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>;
beforeEach(async () => { db = await createTestDb(); s = await seedSalon(db); get.db = null; vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('whether the app is well', () => {
  it('is well only if the every-minute job ran in the last five minutes', async () => {
    expect(await health(db, NOW)).toEqual({ ok: false, why: ['every-minute job'] });
    await noteRun(db, [], NOW);
    expect(await health(db, later(4))).toEqual({ ok: true, why: [] });
    expect(await health(db, later(6))).toEqual({ ok: false, why: ['every-minute job'] });
    expect(await lastRun(db)).toEqual(NOW);
  });
  it('is not well if the database does not answer', async () => {
    const gone = { select: () => { throw new Error('gone'); } } as unknown as Db;
    expect(await health(gone, NOW)).toEqual({ ok: false, why: ['database'] });
  });
  it('the public page says nothing but well or not', async () => {
    let r = await GET();
    expect([r.status, await r.json()]).toEqual([503, { ok: false }]);
    get.db = db;
    r = await GET();
    expect([r.status, await r.json()]).toEqual([503, { ok: false }]);
    await noteRun(db, ['messages'], new Date());
    r = await GET();
    expect([r.status, await r.json()]).toEqual([200, { ok: true }]);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
});

describe('problems', () => {
  const keys = async (now = NOW) => (await findProblems(db, now)).map((p) => p.key);

  it('a part failing three runs in a row, in plain words', async () => {
    for (const errors of [['recordings', 'messages'], ['recordings', 'messages', 'messages'], ['messages']]) await noteRun(db, errors, NOW);
    expect(await findProblems(db, NOW)).toEqual([{ key: 'part:messages', text: 'Sending messages has failed at least three times in a row.' }]);
    await noteRun(db, [], NOW);
    expect(await keys()).toEqual([]);
  });
  it('messages that failed in the last day, counted, with no names or numbers', async () => {
    const m = { businessId: s.biz.id, groupKey: 'g', audience: 'client' as const, channel: 'sms' as const, kind: 'client.booked', to: '+447700900123', text: 'Hi Emma', error: 'no' };
    await db.insert(messages).values([
      { ...m, key: 'a', status: 'failed', dueAt: later(-60) }, { ...m, key: 'b', status: 'unsure', dueAt: later(-60) }, { ...m, key: 'c', status: 'skipped', dueAt: later(-60) },
      { ...m, key: 'd', status: 'failed', dueAt: later(-60 * 25) },
    ]);
    expect(await findProblems(db, NOW)).toEqual([{ key: 'messages', text: 'Some texts or emails did not go through in the last day.' }]);
    expect(await keys(later(60 * 24))).toEqual([]);
  });
  it('a job sheet for a call two hours ago is a problem; a recent one, or one for a call that was erased, is not', async () => {
    const call = (over: Parameters<typeof addCall>[3]) => addCall(db, s.biz.id, null, { durationSeconds: 60, summaryStatus: 'pending', ...over });
    await call({ startedAt: later(-30) });
    await call({ startedAt: later(-120), summaryStatus: 'done' });
    await call({ startedAt: later(-120), summaryStatus: 'none', erasedAt: NOW });
    expect(await keys()).toEqual([]);
    await call({ startedAt: later(-120), summaryStatus: 'failed' });
    expect(await findProblems(db, NOW)).toEqual([{ key: 'job-sheets', text: 'A call ended more than an hour ago and still has no job sheet.' }]);
  });
});
