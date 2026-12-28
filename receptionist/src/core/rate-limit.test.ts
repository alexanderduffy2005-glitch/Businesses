import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { loginAttempts } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { findText } from '@/test/find-text';
import { clearFailures, noteFailure, tooMany } from './rate-limit';

const T = new Date('2027-01-04T09:00:00Z');
const later = (ms: number) => new Date(T.getTime() + ms);
const MIN = 60_000;

describe('counting failures', () => {
  let db: Db;
  beforeEach(async () => { db = await createTestDb(); });

  it('locks a key after 5 failures within 15 minutes, then unlocks', async () => {
    for (let i = 0; i < 5; i++) { expect(await tooMany(db, 'a@x.com', 5, later(i))).toBe(false); await noteFailure(db, 'a@x.com', later(i)); }
    expect(await tooMany(db, 'a@x.com', 5, later(10))).toBe(true);
    expect(await tooMany(db, 'b@x.com', 5, later(10))).toBe(false);
    expect(await tooMany(db, 'a@x.com', 5, later(15 * MIN + 10))).toBe(false);
  });

  it('forgets a key when told to', async () => {
    await noteFailure(db, 'k', T);
    await clearFailures(db, 'k');
    expect(await tooMany(db, 'k', 1, T)).toBe(false);
  });

  it('can look further back', async () => {
    await noteFailure(db, 'k', T);
    expect(await tooMany(db, 'k', 1, later(40 * MIN))).toBe(false);
    expect(await tooMany(db, 'k', 1, later(40 * MIN), 60 * MIN)).toBe(true);
  });

  it('keeps no address or email, and clears out old rows', async () => {
    await noteFailure(db, 'emma@example.com', T);
    expect(await findText(db, 'emma')).toEqual([]);
    await noteFailure(db, 'other', later(25 * 60 * MIN));
    expect(await db.select().from(loginAttempts)).toHaveLength(1);
  });
});
