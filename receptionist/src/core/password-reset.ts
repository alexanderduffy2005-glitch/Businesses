/** Choosing a new password by email. The link works once, for an hour, and only its hash is stored. */
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { passwordResets, users, type User } from '@/db/schema';
import { emailKey } from './login';
import { emailBody } from './notify/format';
import type { MessageSender } from './notify/types';
import { clearFailures, startTries } from './rate-limit';
import { ValidationError } from './setup';

const HOUR_MS = 60 * 60_000;
const PER_EMAIL = 3, PER_ADDRESS = 20;
export const MIN_PASSWORD = 8, MIN_FOUNDER_PASSWORD = 12;

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/** Emails a link, if anyone has this address. Run it after answering, so the answer never shows whether anyone does. */
export async function askReset(db: Db, email: MessageSender, r: { address: string; ip: string; baseUrl: string }, now: Date): Promise<void> {
  const address = r.address.trim().toLowerCase();
  if (!address) return;
  if (!(await startTries(db, [[`reset:${address}`, PER_EMAIL], [`reset-ip:${r.ip}`, PER_ADDRESS]], now, HOUR_MS))) return;
  const [u] = await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.email, address));
  if (!u) return;
  const token = randomBytes(32).toString('base64url');
  await db.transaction(async (tx) => {
    await tx.delete(passwordResets).where(lt(passwordResets.expiresAt, now));
    await tx.delete(passwordResets).where(eq(passwordResets.userId, u.id));
    await tx.insert(passwordResets).values({ tokenHash: hashOf(token), userId: u.id, expiresAt: new Date(now.getTime() + HOUR_MS) });
  });
  const subject = 'Choose a new password';
  const sent = await email.send({
    to: u.email, fromName: 'AI receptionist', sender: null, replyTo: null, subject,
    ...emailBody(subject, [
      { text: 'Someone asked for a new password for your login. If it was you, use this link within an hour. It works once.' },
      { link: { label: 'Choose a new password', url: `${r.baseUrl.replace(/\/+$/, '')}/login/reset?token=${token}` } },
      { text: "If it wasn't you, ignore this email. Your password stays the same." },
    ]),
  }, `reset-${hashOf(token)}`);
  if (!sent.ok) throw new Error(`The password email was not sent: ${sent.error}`);
}

async function hashFor(role: User['role'], password: string): Promise<string> {
  const min = role === 'founder' ? MIN_FOUNDER_PASSWORD : MIN_PASSWORD;
  if (password.length < min) throw new ValidationError(`Password must be at least ${min} characters`);
  return bcrypt.hash(password, role === 'founder' ? 12 : 10);
}

/** Sets the new password and signs that login out everywhere. Two-step sign-in stays as it was. */
export async function resetPassword(db: Db, token: string, password: string, now: Date): Promise<'done' | 'expired'> {
  const usable = and(eq(passwordResets.tokenHash, hashOf(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, now));
  const [who] = await db.select({ id: users.id, role: users.role }).from(passwordResets).innerJoin(users, eq(users.id, passwordResets.userId)).where(usable);
  if (!who) return 'expired';
  const passwordHash = await hashFor(who.role, password);
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const spent = await tx.update(passwordResets).set({ usedAt: now }).where(usable).returning({ userId: passwordResets.userId });
    if (!spent.length) return 'expired';
    const [u] = await tx.update(users).set({ passwordHash, sessionVersion: sql`${users.sessionVersion} + 1` }).where(eq(users.id, who.id)).returning();
    // They may have been locked out for guessing. With two-step on the lock stays, because it also counts wrong codes.
    if (!u.twoStepOnAt) await clearFailures(tx, emailKey(u.email));
    return 'done';
  });
}

/** For someone whose email cannot arrive. Only a script on the hosting side calls this. Two-step sign-in stays as it was. */
export async function setPassword(db: Db, email: string, password: string): Promise<void> {
  const [u] = await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.email, email.trim().toLowerCase()));
  if (!u) throw new Error('No login has that email address');
  const passwordHash = await hashFor(u.role, password);
  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash, sessionVersion: sql`${users.sessionVersion} + 1` }).where(eq(users.id, u.id));
    await tx.delete(passwordResets).where(eq(passwordResets.userId, u.id));
  });
}
