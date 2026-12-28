import { beforeEach, describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { users } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import { checkLogin, sessionUser } from './login';
import { removeUser, setUserRole } from './setup';
import type { SessionUser } from './access';
import { codeAt, confirmTwoStep, startTwoStep } from './two-step';

const NOW = new Date('2027-01-04T09:00:00Z');
const later = (s: number) => new Date(NOW.getTime() + s * 1000);
const code = (secret: string, at: Date) => codeAt(secret, Math.floor(at.getTime() / 30_000));
const FOUNDER: SessionUser = { id: 'f', role: 'founder', businessId: null };

describe('signing in', () => {
  let db: Db, biz: string, olivia: string;
  const login = (r: Partial<{ email: string; password: string; code: string; ip: string }> = {}, now = NOW) =>
    checkLogin(db, { email: 'olivia@example.com', password: 'right-pass', code: '', ip: '1.1.1.1', ...r }, now);
  beforeEach(async () => {
    db = await createTestDb();
    biz = (await seedSalon(db)).biz.id;
    [{ id: olivia }] = await db.insert(users).values({ email: 'olivia@example.com', name: 'Olivia', role: 'owner', businessId: biz, passwordHash: await bcrypt.hash('right-pass', 4) }).returning();
  });

  it('needs only a password until two-step is on', async () => {
    expect(await login()).toMatchObject({ ok: true, user: { id: olivia } });
    expect(await login({ email: ' Olivia@Example.com ' })).toMatchObject({ ok: true });
    expect(await login({ password: 'wrong' })).toEqual({ ok: false, why: 'wrong' });
    expect(await login({ email: 'nobody@example.com' })).toEqual({ ok: false, why: 'wrong' });
  });

  it('asks for a code only once the password is right', async () => {
    const { secret } = await startTwoStep(db, olivia);
    await confirmTwoStep(db, olivia, code(secret, NOW), NOW);
    expect(await login({ password: 'wrong' })).toEqual({ ok: false, why: 'wrong' });
    expect(await login()).toEqual({ ok: false, why: 'code-needed' });
    expect(await login({ code: '000000' })).toEqual({ ok: false, why: 'code-wrong' });
    expect(await login({ code: code(secret, later(60)) }, later(60))).toMatchObject({ ok: true });
    expect(await login({ code: code(secret, later(60)) }, later(61))).toEqual({ ok: false, why: 'code-wrong' });
  });

  it('five wrong passwords or codes lock an email for 15 minutes, from anywhere', async () => {
    const { secret } = await startTwoStep(db, olivia);
    await confirmTwoStep(db, olivia, code(secret, NOW), NOW);
    for (let i = 0; i < 3; i++) await login({ password: 'wrong', ip: `2.2.2.${i}` });
    for (let i = 0; i < 2; i++) await login({ code: '000000', ip: `3.3.3.${i}` });
    expect(await login({ code: code(secret, later(60)) }, later(60))).toEqual({ ok: false, why: 'too-many' });
    expect(await login({ code: code(secret, later(1000)) }, later(1000))).toMatchObject({ ok: true });
  });

  it('guesses that arrive together are limited too, and the right password alone counts as nothing', async () => {
    const { secret } = await startTwoStep(db, olivia);
    await confirmTwoStep(db, olivia, code(secret, NOW), NOW);
    for (let i = 0; i < 8; i++) expect(await login()).toEqual({ ok: false, why: 'code-needed' });
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => login({ code: String(100_000 + i), ip: `2.2.2.${i}` })));
    expect(all.filter((r) => !r.ok && r.why === 'code-wrong').length).toBeLessThanOrEqual(5);
  });

  it('signing in properly leaves nothing counted against the address', async () => {
    for (let i = 0; i < 35; i++) expect(await login()).toMatchObject({ ok: true });
  });

  it('thirty wrong from one address lock that address, but not its emails elsewhere', async () => {
    for (let i = 0; i < 30; i++) await login({ email: `x${i}@example.com`, password: 'wrong' });
    expect(await login()).toEqual({ ok: false, why: 'too-many' });
    expect(await login({ ip: '9.9.9.9' })).toMatchObject({ ok: true });
  });

  describe('who a session belongs to', () => {
    const session = (sv = 0) => sessionUser(db, { uid: olivia, sv });
    it('is looked up each time, so a changed role or name counts at once', async () => {
      expect(await session()).toEqual({ id: olivia, role: 'owner', businessId: biz, name: 'Olivia', mustSetUpTwoStep: false });
      await setUserRole(db, FOUNDER, biz, olivia, 'staff');
      expect(await session()).toBeNull();
      expect(await session(1)).toMatchObject({ role: 'staff' });
    });
    it('ends when the login is removed', async () => {
      await removeUser(db, FOUNDER, biz, olivia);
      expect(await session()).toBeNull();
    });
    it('is nobody for a missing, old or made-up one', async () => {
      for (const t of [{}, { uid: olivia }, { uid: 'nonsense', sv: 0 }, { uid: olivia, sv: 5 }]) expect(await sessionUser(db, t)).toBeNull();
    });
    it('makes the founder set up two-step first, except on the built-in database', async () => {
      const [f] = await db.insert(users).values({ email: 'f@example.com', name: 'F', role: 'founder', passwordHash: 'x' }).returning();
      const must = async (url: string) => (await sessionUser(db, { uid: f.id, sv: 0 }, { DATABASE_URL: url }))?.mustSetUpTwoStep;
      expect(await must('postgres://db.example.com/x')).toBe(true);
      expect(await must('pglite:.data/dev')).toBe(false);
      const { secret } = await startTwoStep(db, f.id);
      await confirmTwoStep(db, f.id, code(secret, NOW), NOW);
      expect(await must('postgres://db.example.com/x')).toBe(false);
    });
  });

  it('only the founder removes logins or changes roles, and only those of a business', async () => {
    const owner: SessionUser = { id: olivia, role: 'owner', businessId: biz };
    await expect(removeUser(db, owner, biz, olivia)).rejects.toThrow('Not allowed');
    await expect(setUserRole(db, owner, biz, olivia, 'staff')).rejects.toThrow('Not allowed');
    const [f] = await db.insert(users).values({ email: 'f@example.com', name: 'F', role: 'founder', passwordHash: 'x' }).returning();
    await expect(removeUser(db, { ...FOUNDER, id: f.id }, biz, f.id)).rejects.toThrow('Not found');
    expect(await db.select().from(users).where(eq(users.id, f.id))).toHaveLength(1);
  });
});
