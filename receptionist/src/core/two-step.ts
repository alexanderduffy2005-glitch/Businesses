/** Two-step sign-in: a six-digit code from a phone app (RFC 6238), or one of ten backup codes. */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt } from 'node:crypto';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import QRCode from 'qrcode';
import type { Db } from '@/db/client';
import { users, type User } from '@/db/schema';
import { NotFoundError } from './errors';
import { clearFailures, noteFailure, tooMany } from './rate-limit';
import { authSecret, checkSecret } from './secret';
import { ValidationError } from './setup';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** No letters or digits that look alike. */
const CLEAR = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BACKUP_CODES = 10;
const STEP_MS = 30_000;
const WRONG = "That code isn't right. Check your phone's clock is right and try the newest code.";

function fromBase32(s: string): Buffer {
  let bits = '';
  for (const c of s) bits += BASE32.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
}

/** 160 bits, as phone apps expect it. */
export const newSecret = (): string => Array.from(randomBytes(32), (b) => BASE32[b % 32]).join('');

export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The step a code belongs to, or null. The one before and the one after count too, for clocks that are a little out. */
export function checkCode(secret: string, code: string, now: Date, lastStep: number | null): number | null {
  const typed = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(typed)) return null;
  const current = Math.floor(now.getTime() / STEP_MS);
  for (const step of [current, current - 1, current + 1]) {
    if (checkSecret(typed, codeAt(secret, step))) return lastStep !== null && step <= lastStep ? null : step;
  }
  return null;
}

// ---- Keeping the secret

const key = () => Buffer.from(hkdfSync('sha256', authSecret(), '', 'two-step', 32));

function hide(secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  return Buffer.concat([iv, c.update(secret, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}

/** Null when it was hidden with a different server key. */
function reveal(hidden: string): string | null {
  try {
    const b = Buffer.from(hidden, 'base64');
    const d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(b.subarray(-16));
    return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
  } catch { return null; }
}

const plain = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashOf = (code: string) => createHash('sha256').update(plain(code)).digest('hex');
/** "ABCDE-FGHJK" */
function newBackupCode(): string {
  const c = Array.from({ length: 10 }, () => CLEAR[randomInt(CLEAR.length)]).join('');
  return `${c.slice(0, 5)}-${c.slice(5)}`;
}

// ---- Turning it on and off

async function get(db: Db, userId: string): Promise<User> {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) throw new NotFoundError();
  return u;
}

/** Makes a new secret for the phone app. It does nothing until a code from it has been confirmed. */
export async function startTwoStep(db: Db, userId: string): Promise<{ secret: string; qrSvg: string }> {
  const u = await get(db, userId);
  if (u.twoStepOnAt) throw new ValidationError('Two-step sign-in is already on');
  const secret = newSecret();
  await db.update(users).set({ twoStepSecret: hide(secret), twoStepLastStep: null }).where(and(eq(users.id, userId), isNull(users.twoStepOnAt)));
  const uri = `otpauth://totp/${encodeURIComponent(`Receptionist:${u.email}`)}?secret=${secret}&issuer=Receptionist`;
  return { secret, qrSvg: await QRCode.toString(uri, { type: 'svg', margin: 1 }) };
}

/** Turns it on. Returns the backup codes, which are never shown again. */
export async function confirmTwoStep(db: Db, userId: string, code: string, now: Date): Promise<string[]> {
  const u = await get(db, userId);
  if (u.twoStepOnAt) throw new ValidationError('Two-step sign-in is already on');
  const secret = u.twoStepSecret && reveal(u.twoStepSecret);
  if (!secret) throw new ValidationError('Start again: reload the page');
  const step = checkCode(secret, code, now, u.twoStepLastStep);
  if (step === null) throw new ValidationError(WRONG);
  const codes = Array.from({ length: BACKUP_CODES }, newBackupCode);
  const [on] = await db.update(users).set({ twoStepOnAt: now, twoStepLastStep: step, backupCodes: codes.map(hashOf) })
    .where(and(eq(users.id, userId), isNull(users.twoStepOnAt), eq(users.twoStepSecret, u.twoStepSecret!))).returning({ id: users.id });
  if (!on) throw new ValidationError('Start again: reload the page');
  return codes;
}

/** Checks a code from the phone or a backup code, and uses it up. Two people typing the same one at once: only one gets in. */
export async function spendCode(db: Db, u: User, code: string, now: Date): Promise<boolean> {
  const secret = u.twoStepSecret && reveal(u.twoStepSecret);
  const step = secret ? checkCode(secret, code, now, u.twoStepLastStep) : null;
  if (step !== null) {
    const done = await db.update(users).set({ twoStepLastStep: step })
      .where(and(eq(users.id, u.id), or(isNull(users.twoStepLastStep), lt(users.twoStepLastStep, step)))).returning({ id: users.id });
    return done.length > 0;
  }
  if (plain(code).length !== 10) return false;
  const hash = hashOf(code);
  const done = await db.update(users).set({ backupCodes: sql`${users.backupCodes} - ${hash}::text` })
    .where(and(eq(users.id, u.id), sql`jsonb_exists(${users.backupCodes}, ${hash}::text)`)).returning({ id: users.id });
  return done.length > 0;
}

const OFF = { twoStepSecret: null, twoStepOnAt: null, twoStepLastStep: null, backupCodes: [] as string[] };

/** Turns it off, with a code. The founder uses this to move to a new phone: they are asked to set it up again at once. */
export async function stopTwoStep(db: Db, userId: string, code: string, now: Date): Promise<void> {
  const u = await get(db, userId);
  if (!u.twoStepOnAt) return;
  const guesses = `two-step:${userId}`;
  if (await tooMany(db, guesses, 5, now)) throw new ValidationError('Too many tries. Wait 15 minutes.');
  if (!(await spendCode(db, u, code, now))) {
    await noteFailure(db, guesses, now);
    throw new ValidationError(WRONG);
  }
  await clearFailures(db, guesses);
  await db.update(users).set(OFF).where(eq(users.id, userId));
}

/** For someone with neither phone nor codes. Only a script on the hosting side calls this. */
export async function resetTwoStep(db: Db, email: string): Promise<void> {
  const done = await db.update(users).set({ ...OFF, sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.email, email.trim().toLowerCase())).returning({ id: users.id });
  if (!done.length) throw new Error('No login has that email address');
}
