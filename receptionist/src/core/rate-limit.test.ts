import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { loginAttempts } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { findText } from '@/test/find-text';
import { clearFailures, dropTries, startTries } from './rate-limit';

const T = new Date('2027-01-04T09:00:00Z');
const later = (ms: number) => new Date(T.getTime() + ms);
const MIN = 60_000;

describe('counting failures', () => {
  let db: Db;
  beforeEach(async () => { db = await createTestDb(); });

  const start = (key: string, max: number, now: Date, windowMs?: number) => startTries(db, [[key, max]], now, windowMs);

  it('allows 5 tries within 15 minutes, then more later', async () => {
    for (let i = 0; i < 5; i++) expect(await start('a@x.com', 5, later(i))).not.toBeNull();
    expect(await start('a@x.com', 5, later(10))).toBeNull();
    expect(await start('b@x.com', 5, later(10))).not.toBeNull();
    expect(await start('a@x.com', 5, later(15 * MIN + 10))).not.toBeNull();
  });

  it('never allows more than 5, however many arrive together', async () => {
    const tries = await Promise.all(Array.from({ length: 40 }, () => start('k', 5, T)));
    expect(tries.filter(Boolean).length).toBeLessThanOrEqual(5);
  });

  it('a refused try is not counted, under any of its keys', async () => {
    await start('full', 1, T);
    expect(await startTries(db, [['spare', 1], ['full', 1]], T)).toBeNull();
    expect(await start('spare', 1, T)).not.toBeNull();
  });

  it('forgets a try, or a key, when told to', async () => {
    await dropTries(db, (await start('k', 1, T))!);
    expect(await start('k', 1, T)).not.toBeNull();
    await clearFailures(db, 'k');
    expect(await start('k', 1, T)).not.toBeNull();
  });

  it('can look further back', async () => {
    await start('k', 1, T);
    expect(await start('k', 1, later(40 * MIN), 60 * MIN)).toBeNull();
    expect(await start('k', 1, later(40 * MIN))).not.toBeNull();
  });

  it('keeps no address or email, and clears out old rows', async () => {
    await start('emma@example.com', 5, T);
    expect(await findText(db, 'emma')).toEqual([]);
    await start('other', 5, later(25 * 60 * MIN));
    expect(await db.select().from(loginAttempts)).toHaveLength(1);
  });
});
