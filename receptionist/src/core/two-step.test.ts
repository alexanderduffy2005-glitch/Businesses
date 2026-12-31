import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { users } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { findText } from '@/test/find-text';
import { checkCode, codeAt, confirmTwoStep, newSecret, resetTwoStep, startTwoStep, stopTwoStep, spendCode } from './two-step';

const RFC = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const NOW = new Date('2027-01-04T09:00:00Z');
const step = Math.floor(NOW.getTime() / 30_000);
const later = (s: number) => new Date(NOW.getTime() + s * 1000);

describe('codes', () => {
  it.each([[59, '287082'], [1111111109, '081804'], [2000000000, '279037']])('match the standard at %i', (t, code) =>
    expect(codeAt(RFC, Math.floor(t / 30))).toBe(code));
  it('allows the one before and after, and never the same one twice', () => {
    for (const d of [-1, 0, 1]) expect(checkCode(RFC, codeAt(RFC, step + d), NOW, null)).toBe(step + d);
    for (const d of [-2, 2]) expect(checkCode(RFC, codeAt(RFC, step + d), NOW, null)).toBeNull();
    expect(checkCode(RFC, codeAt(RFC, step), NOW, step)).toBeNull();
    expect(checkCode(RFC, codeAt(RFC, step - 1), NOW, step)).toBeNull();
  });
  it('allows spaces, and refuses anything else', () => {
    const c = codeAt(RFC, step);
    expect(checkCode(RFC, `${c.slice(0, 3)} ${c.slice(3)} `, NOW, null)).toBe(step);
    for (const bad of ['', '12345', '1234567', 'abcdef']) expect(checkCode(RFC, bad, NOW, null)).toBeNull();
  });
  it('makes a new secret each time', () => {
    expect(newSecret()).toMatch(/^[A-Z2-7]{32}$/);
    expect(newSecret()).not.toBe(newSecret());
  });
});

describe('setting it up', () => {
  let db: Db, id: string;
  const user = async () => (await db.select().from(users).where(eq(users.id, id)))[0];
  beforeEach(async () => {
    db = await createTestDb();
    [{ id }] = await db.insert(users).values({ email: 'f@example.com', name: 'F', role: 'founder', passwordHash: 'x' }).returning();
  });

  it('is on only once a code from the phone has been typed, and gives ten backup codes', async () => {
    const { secret, qrSvg } = await startTwoStep(db, id);
    expect(qrSvg).toContain('<svg');
    expect((await user()).twoStepOnAt).toBeNull();
    await expect(confirmTwoStep(db, id, '000000', NOW)).rejects.toThrow("That code isn't right");
    const codes = await confirmTwoStep(db, id, codeAt(secret, step), NOW);
    expect(new Set(codes).size).toBe(10);
    expect((await user()).twoStepOnAt).toEqual(NOW);
  });

  it('keeps neither the secret nor the backup codes readable in the database', async () => {
    const { secret } = await startTwoStep(db, id);
    const [code] = await confirmTwoStep(db, id, codeAt(secret, step), NOW);
    expect(await findText(db, secret)).toEqual([]);
    expect(await findText(db, code)).toEqual([]);
    expect(await findText(db, code.replace('-', ''))).toEqual([]);
  });

  it('a backup code works once, however it is typed; so does a code from the phone', async () => {
    const { secret } = await startTwoStep(db, id);
    const [a, b] = await confirmTwoStep(db, id, codeAt(secret, step), NOW);
    expect(await spendCode(db, await user(), ` ${a.toLowerCase().replace('-', ' ')}`, NOW)).toBe(true);
    expect(await spendCode(db, await user(), a, NOW)).toBe(false);
    expect(await spendCode(db, await user(), b, NOW)).toBe(true);
    const before = await user();
    const next = codeAt(secret, step + 1);
    // Two people typing it at the same moment: one gets in.
    expect((await Promise.all([spendCode(db, before, next, later(30)), spendCode(db, before, next, later(30))])).sort()).toEqual([false, true]);
  });

  it('cannot be started again while it is on, and turning it off needs a code', async () => {
    const { secret } = await startTwoStep(db, id);
    const [code] = await confirmTwoStep(db, id, codeAt(secret, step), NOW);
    await expect(startTwoStep(db, id)).rejects.toThrow('already on');
    await expect(stopTwoStep(db, id, 'nope', NOW)).rejects.toThrow("That code isn't right");
    await stopTwoStep(db, id, code, NOW);
    expect(await user()).toMatchObject({ twoStepSecret: null, twoStepOnAt: null, backupCodes: [], twoStepLastStep: null });
  });

  it('guessing codes to turn it off is limited', async () => {
    const { secret } = await startTwoStep(db, id);
    const [code] = await confirmTwoStep(db, id, codeAt(secret, step), NOW);
    for (let i = 0; i < 5; i++) await expect(stopTwoStep(db, id, 'nope', NOW)).rejects.toThrow();
    await expect(stopTwoStep(db, id, code, NOW)).rejects.toThrow('Too many');
  });

  it('even when the guesses arrive together', async () => {
    const { secret } = await startTwoStep(db, id);
    await confirmTwoStep(db, id, codeAt(secret, step), NOW);
    const all = await Promise.allSettled(Array.from({ length: 40 }, () => stopTwoStep(db, id, 'nope', NOW)));
    expect(all.filter((r) => r.status === 'rejected' && !String(r.reason).includes('Too many')).length).toBeLessThanOrEqual(5);
  });

  it('a founder with no phone and no codes can be let back in from the hosting side, and is signed out everywhere', async () => {
    const { secret } = await startTwoStep(db, id);
    await confirmTwoStep(db, id, codeAt(secret, step), NOW);
    await resetTwoStep(db, 'F@Example.com');
    expect(await user()).toMatchObject({ twoStepSecret: null, twoStepOnAt: null, sessionVersion: 1 });
    await expect(resetTwoStep(db, 'nobody@example.com')).rejects.toThrow('No login');
  });

  it('a code cannot be checked if the server key has changed, and does not crash', async () => {
    const { secret } = await startTwoStep(db, id);
    await confirmTwoStep(db, id, codeAt(secret, step), NOW);
    vi.stubEnv('AUTH_SECRET', 'another');
    expect(await spendCode(db, await user(), codeAt(secret, step + 1), later(30))).toBe(false);
    vi.unstubAllEnvs();
  });
});
