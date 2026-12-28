import { beforeEach, describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { passwordResets, users } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { findText } from '@/test/find-text';
import { seedSalon } from '@/test/fixtures';
import { checkLogin } from './login';
import type { Content, MessageSender, SendResult } from './notify/types';
import { askReset, resetPassword, setPassword } from './password-reset';

const NOW = new Date('2027-01-04T09:00:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

let db: Db, id: string, sent: Content[], email: MessageSender;
beforeEach(async () => {
  db = await createTestDb();
  const biz = (await seedSalon(db)).biz.id;
  [{ id }] = await db.insert(users).values({ email: 'olivia@example.com', name: 'Olivia', role: 'owner', businessId: biz, passwordHash: await bcrypt.hash('old-password', 4) }).returning();
  sent = [];
  email = { name: 'fake', send: async (c): Promise<SendResult> => { sent.push(c); return { ok: true, id: 'x' }; } };
});
const ask = (now = NOW, address = 'olivia@example.com', ip = '1.1.1.1') => askReset(db, email, { address, ip, baseUrl: 'https://app.test/' }, now);
const token = (n = sent.length - 1) => /https:\/\/app\.test\/login\/reset\?token=([\w-]+)/.exec(sent[n].text)![1];
const user = async () => (await db.select().from(users).where(eq(users.id, id)))[0];
const signIn = (password: string, now = NOW) => checkLogin(db, { email: 'olivia@example.com', password, code: '', ip: '5.5.5.5' }, now);

describe('a forgotten password', () => {
  it('works once, for an hour, and signs everyone else out', async () => {
    await ask(NOW, ' Olivia@Example.com ');
    expect(sent).toMatchObject([{ to: 'olivia@example.com', subject: 'Choose a new password' }]);
    expect(await resetPassword(db, token(), 'new-password', later(59))).toBe('done');
    expect((await user()).sessionVersion).toBe(1);
    expect(await signIn('new-password')).toMatchObject({ ok: true });
    expect(await signIn('old-password')).toMatchObject({ ok: false });
    expect(await resetPassword(db, token(), 'another-password', later(59))).toBe('expired');
    await ask(later(60));
    expect(await resetPassword(db, token(), 'another-password', later(120))).toBe('expired');
    expect(await signIn('new-password')).toMatchObject({ ok: true });
  });
  it('two people using one link at once: only one wins', async () => {
    await ask();
    const r = await Promise.all(['password-a', 'password-b'].map((p) => resetPassword(db, token(), p, NOW)));
    expect(r.sort()).toEqual(['done', 'expired']);
  });
  it('asking again cancels the last link', async () => {
    await ask(); await ask(later(1));
    expect(await resetPassword(db, token(0), 'new-password', later(2))).toBe('expired');
    expect(await resetPassword(db, token(1), 'new-password', later(2))).toBe('done');
  });
  it('says and does the same for an address nobody has', async () => {
    for (const a of ['nobody@example.com', '', 'nonsense']) await expect(ask(NOW, a)).resolves.toBeUndefined();
    expect(sent).toEqual([]);
    expect(await db.select().from(passwordResets)).toEqual([]);
  });
  it('three an hour for one address, from anywhere', async () => {
    for (let i = 0; i < 5; i++) await ask(later(i), 'olivia@example.com', `1.1.1.${i}`);
    expect(sent).toHaveLength(3);
    expect(await resetPassword(db, token(2), 'new-password', later(5))).toBe('done'); // the last one sent still works
    await ask(later(61));
    expect(sent).toHaveLength(4);
  });
  it('the link is not in the database', async () => {
    await ask();
    expect(await findText(db, token())).toEqual([]);
  });
  it('leaves two-step sign-in on', async () => {
    await db.update(users).set({ twoStepOnAt: NOW, twoStepSecret: 'kept' }).where(eq(users.id, id));
    await ask();
    await resetPassword(db, token(), 'new-password', NOW);
    expect(await user()).toMatchObject({ twoStepOnAt: NOW, twoStepSecret: 'kept' });
    expect(await signIn('new-password')).toEqual({ ok: false, why: 'code-needed' });
  });
  it('lets someone in who was locked out for guessing, but not past two-step', async () => {
    for (let i = 0; i < 5; i++) await signIn('guess');
    await ask();
    await resetPassword(db, token(), 'new-password', NOW);
    expect(await signIn('new-password')).toMatchObject({ ok: true });
    await db.update(users).set({ twoStepOnAt: NOW }).where(eq(users.id, id));
    for (let i = 0; i < 5; i++) await signIn('guess');
    await ask();
    await resetPassword(db, token(), 'newer-password', NOW);
    expect(await signIn('newer-password')).toEqual({ ok: false, why: 'too-many' });
  });
  it('a new password needs 8 characters, and 12 for the founder', async () => {
    await ask();
    await expect(resetPassword(db, token(), 'seven77', NOW)).rejects.toThrow('at least 8 characters');
    await db.update(users).set({ role: 'founder', businessId: null }).where(eq(users.id, id));
    await expect(resetPassword(db, token(), 'eleven-char', NOW)).rejects.toThrow('at least 12 characters');
    expect(await resetPassword(db, token(), 'twelve-chars', NOW)).toBe('done'); // a poor choice does not use the link up
  });
  it('says so when the email is refused, without the address', async () => {
    email.send = async () => ({ ok: false, retry: true, error: 'refused' });
    await expect(ask()).rejects.toThrow('The password email was not sent: refused');
  });
  it('nonsense is just expired', async () => {
    for (const t of ['', 'x', '../..', 'a'.repeat(5000)]) expect(await resetPassword(db, t, 'new-password', NOW)).toBe('expired');
  });
});

describe('a password set from the hosting side, for when no email can arrive', () => {
  it('works, signs that login out everywhere, and ends any link already sent', async () => {
    await ask();
    await setPassword(db, ' Olivia@Example.com', 'brand-new-one');
    expect(await user()).toMatchObject({ sessionVersion: 1 });
    expect(await signIn('brand-new-one')).toMatchObject({ ok: true });
    expect(await signIn('old-password')).toMatchObject({ ok: false });
    expect(await resetPassword(db, token(), 'someone-else', later(1))).toBe('expired');
  });
  it('needs a login that exists and a long enough password', async () => {
    await expect(setPassword(db, 'nobody@example.com', 'brand-new-one')).rejects.toThrow('No login has that email address');
    await db.update(users).set({ role: 'founder', businessId: null }).where(eq(users.id, id));
    await expect(setPassword(db, 'olivia@example.com', 'elevenchars')).rejects.toThrow('at least 12 characters');
  });
});
