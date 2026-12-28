import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { users } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import { tellFounder } from './alerts';
import type { Problem } from './health';
import type { Content, SendResult } from './notify/types';

const NOW = new Date('2027-01-04T10:00:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const A: Problem = { key: 'part:messages', text: 'Sending messages has failed at least three times in a row.' };
const B: Problem = { key: 'job-sheets', text: 'A call has no job sheet.' };
const HOUR = 60, DAY = 24 * HOUR;

let db: Db, sent: Content[], result: SendResult | 'throw';
const email = { name: 'fake', send: async (c: Content): Promise<SendResult> => { if (result === 'throw') throw new Error('timed out'); if (result.ok) sent.push(c); return result; } };
const tell = (problems: Problem[], now = NOW) => tellFounder(db, email, problems, 'https://app.test', now);
beforeEach(async () => {
  db = await createTestDb();
  const biz = (await seedSalon(db)).biz.id;
  await db.insert(users).values([{ email: 'me@example.com', name: 'Me', role: 'founder', passwordHash: 'x' }, { email: 'olivia@example.com', name: 'O', role: 'owner', businessId: biz, passwordHash: 'x' }]);
  [sent, result] = [[], { ok: true, id: '1' }];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

it('tells the founder once, then daily, and again if it comes back', async () => {
  expect(await tell([A])).toBe(1);
  expect(sent).toMatchObject([{ to: 'me@example.com', subject: 'Something is wrong with your AI receptionist' }]);
  expect(sent[0].text).toContain(A.text);
  expect(sent[0].text).toContain('https://app.test/admin/system');
  expect(await tell([A], later(1))).toBe(0);
  expect(await tell([A, B], later(2))).toBe(1); // only the new one
  expect(sent[1].text).not.toContain(A.text);
  expect(await tell([A], later(DAY))).toBe(1);
  expect(await tell([], later(DAY + 2 * HOUR))).toBe(0);
  expect(await tell([A], later(DAY + 3 * HOUR))).toBe(1);
});
it('a problem that comes and goes is not an email every few minutes', async () => {
  for (let i = 0; i < 30; i++) await tell(i % 2 ? [] : [A], later(i));
  expect(sent).toHaveLength(1);
});
it('if the email is refused, it is tried again next minute', async () => {
  result = { ok: false, retry: true, error: 'no' };
  await expect(tell([A])).rejects.toThrow('no');
  result = { ok: true, id: '1' };
  expect(await tell([A], later(1))).toBe(1);
});
it('if it is not known whether it arrived, it is tried again in an hour', async () => {
  result = 'throw';
  await expect(tell([A])).rejects.toThrow('timed out');
  result = { ok: true, id: '1' };
  expect(await tell([A], later(1))).toBe(0);
  expect(await tell([A], later(61))).toBe(1);
});
it('two runs at once send one email', async () => {
  const r = await Promise.all([tell([A]), tell([A])]);
  expect(r.sort()).toEqual([0, 1]);
});
it('every founder login is told, and nothing is sent when all is well', async () => {
  await tell([]);
  expect(sent).toEqual([]);
  await db.insert(users).values({ email: 'two@example.com', name: 'Two', role: 'founder', passwordHash: 'x' });
  const send = email.send;
  email.send = async (c) => { if (c.to === 'me@example.com' && !sent.length) { sent.push(c); throw new Error('timed out'); } return send(c); };
  expect(await tell([A])).toBe(1); // one that fails does not keep it from the other
  email.send = send;
  expect(sent.map((c) => c.to).sort()).toEqual(['me@example.com', 'two@example.com']);
});
