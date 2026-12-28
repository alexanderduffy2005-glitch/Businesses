/** Counts failures in the database, because the online app runs as several copies that share no memory. */
import { createHmac } from 'node:crypto';
import { and, count, eq, gt, lt } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { loginAttempts } from '@/db/schema';
import { authSecret } from './secret';

const WINDOW_MS = 15 * 60_000;
const KEEP_MS = 24 * 60 * 60_000;

/** Emails and addresses are never stored, only what they turn into with the server's key. */
const hidden = (key: string) => createHmac('sha256', authSecret()).update(key).digest('hex');

export async function tooMany(db: Db, key: string, max: number, now: Date, windowMs = WINDOW_MS): Promise<boolean> {
  const [{ n }] = await db.select({ n: count() }).from(loginAttempts)
    .where(and(eq(loginAttempts.key, hidden(key)), gt(loginAttempts.at, new Date(now.getTime() - windowMs))));
  return Number(n) >= max;
}

export async function noteFailure(db: Db, key: string, now: Date): Promise<void> {
  await db.delete(loginAttempts).where(lt(loginAttempts.at, new Date(now.getTime() - KEEP_MS)));
  await db.insert(loginAttempts).values({ key: hidden(key), at: now });
}

export async function clearFailures(db: Db, key: string): Promise<void> {
  await db.delete(loginAttempts).where(eq(loginAttempts.key, hidden(key)));
}
