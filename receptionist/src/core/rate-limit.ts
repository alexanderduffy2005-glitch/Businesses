/** Counts failures in the database, because the online app runs as several copies that share no memory. */
import { createHmac } from 'node:crypto';
import { and, count, eq, gt, inArray, lt } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { loginAttempts } from '@/db/schema';
import { authSecret } from './secret';

const WINDOW_MS = 15 * 60_000;
const KEEP_MS = 24 * 60 * 60_000;

/** Emails and addresses are never stored, only what they turn into with the server's key. */
const hidden = (key: string) => createHmac('sha256', authSecret()).update(key).digest('hex');

export type Tries = string[];

/**
 * Counts one try under each key, or returns null if any key has had its fill. It is counted before anything is checked,
 * so guesses that arrive together cannot all slip in ahead of the count. Drop it again if it turns out not to be a failure.
 */
export async function startTries(db: Db, keys: [key: string, max: number][], now: Date, windowMs = WINDOW_MS): Promise<Tries | null> {
  await db.delete(loginAttempts).where(lt(loginAttempts.at, new Date(now.getTime() - KEEP_MS)));
  const mine: Tries = [];
  for (const [key, max] of keys) {
    const [{ id }] = await db.insert(loginAttempts).values({ key: hidden(key), at: now }).returning({ id: loginAttempts.id });
    mine.push(id);
    const [{ n }] = await db.select({ n: count() }).from(loginAttempts)
      .where(and(eq(loginAttempts.key, hidden(key)), gt(loginAttempts.at, new Date(now.getTime() - windowMs))));
    if (Number(n) > max) { await dropTries(db, mine); return null; }
  }
  return mine;
}

export async function dropTries(db: Db, tries: Tries): Promise<void> {
  await db.delete(loginAttempts).where(inArray(loginAttempts.id, tries));
}

export async function clearFailures(db: Db, key: string): Promise<void> {
  await db.delete(loginAttempts).where(eq(loginAttempts.key, hidden(key)));
}
