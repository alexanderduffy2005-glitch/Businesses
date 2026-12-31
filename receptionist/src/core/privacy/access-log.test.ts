import { beforeEach, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { accessLog, calls, clients, users } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { findText } from '@/test/find-text';
import { addCall, seedSalon } from '@/test/fixtures';
import type { SessionUser } from '../access';
import { ForbiddenError, NotFoundError } from '../errors';
import { listAccess, logAccess } from './access-log';
import { eraseCaller, eraseClient } from './erase';
import { fakeStore } from '@/test/store';

const NOW = new Date('2027-01-20T10:00:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const store = fakeStore({ put: async () => {}, get: async () => null, delete: async () => {} });

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>, owner: SessionUser, founder: SessionUser, staff: SessionUser;
beforeEach(async () => {
  db = await createTestDb();
  s = await seedSalon(db);
  const add = async (role: 'owner' | 'founder' | 'staff', name: string) => {
    const [u] = await db.insert(users).values({ businessId: role === 'founder' ? null : s.biz.id, email: `${role}@x.test`, passwordHash: 'x', role, name }).returning();
    return { id: u.id, role, businessId: u.businessId };
  };
  [owner, founder, staff] = [await add('owner', 'Olive'), await add('founder', 'Fred'), await add('staff', 'Stan')];
});
const list = async () => (await listAccess(db, owner, s.biz.id, 1)).rows;

it('records who, what and when, and counts a reload once', async () => {
  const c = await addCall(db, s.biz.id, s.emma.id, { startedAt: new Date('2027-01-04T10:00:00Z') });
  await logAccess(db, owner, s.biz.id, 'call.opened', c.id, NOW);
  await logAccess(db, owner, s.biz.id, 'call.opened', c.id, later(4));
  expect(await list()).toEqual([{ at: NOW, who: 'Olive', what: 'Opened the call on Mon 4 Jan 10:00' }]);
  await logAccess(db, owner, s.biz.id, 'call.opened', c.id, later(6));
  await logAccess(db, owner, s.biz.id, 'recording.played', c.id, later(7));
  await logAccess(db, founder, s.biz.id, 'client.opened', s.emma.id, later(8));
  expect((await list()).map((r) => `${r.who}: ${r.what}`)).toEqual([
    "Fred: Opened Emma Clarke's page", 'Olive: Played the recording of the call on Mon 4 Jan 10:00',
    'Olive: Opened the call on Mon 4 Jan 10:00', 'Olive: Opened the call on Mon 4 Jan 10:00',
  ]);
});

it('never keeps the name of someone who was deleted, and records the deletion', async () => {
  await logAccess(db, owner, s.biz.id, 'client.downloaded', s.emma.id, NOW);
  await logAccess(db, owner, s.biz.id, 'client.opened', s.emma.id, NOW);
  expect((await list()).map((r) => r.what)).toContain("Downloaded Emma Clarke's data");
  await eraseClient(db, store, owner, s.biz.id, s.emma.id, 'Emma Clarke', later(1));
  expect(await findText(db, 'Emma')).toEqual([]);
  const c = await addCall(db, s.biz.id, null, { fromNumber: 'withheld' });
  await eraseCaller(db, store, founder, s.biz.id, c.id, 'delete', later(2));
  expect((await list()).map((r) => `${r.who}: ${r.what}`).slice(0, 2)).toEqual(['Fred: Deleted a caller', 'Olive: Deleted a client']);
  expect((await list()).map((r) => r.what)).toEqual(expect.arrayContaining(["Downloaded a client's data (since deleted)", "Opened a client's page (since deleted)"]));
});

it('is for the owner and founder of that business only', async () => {
  const other = await seedSalon(db, 'other');
  await expect(listAccess(db, staff, s.biz.id, 1)).rejects.toBeInstanceOf(ForbiddenError);
  await expect(listAccess(db, owner, other.biz.id, 1)).rejects.toBeInstanceOf(NotFoundError);
  await logAccess(db, founder, other.biz.id, 'client.opened', other.emma.id, NOW);
  expect(await list()).toEqual([]);
  expect((await listAccess(db, founder, other.biz.id, 1)).rows).toHaveLength(1);
});

it('shows fifty a page, and copes with a page that does not exist', async () => {
  await db.insert(accessLog).values(Array.from({ length: 51 }, (_, i) => ({ businessId: s.biz.id, userName: 'Olive', action: 'business.downloaded', createdAt: later(i) })));
  expect(await listAccess(db, owner, s.biz.id, 1)).toMatchObject({ pages: 2 });
  expect((await listAccess(db, owner, s.biz.id, 2)).rows).toEqual([{ at: NOW, who: 'Olive', what: "Downloaded all of the business's data" }]);
  expect((await listAccess(db, owner, s.biz.id, -3)).rows).toHaveLength(50);
});

it('a login that has gone still shows, and a failure to record never stops the page', async () => {
  await logAccess(db, owner, s.biz.id, 'client.opened', s.emma.id, NOW);
  await db.delete(users).where(eq(users.id, owner.id));
  expect((await listAccess(db, founder, s.biz.id, 1)).rows[0].who).toBe('Olive');
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  await expect(logAccess(db, founder, crypto.randomUUID(), 'client.opened', s.emma.id, NOW)).resolves.toBeUndefined();
  expect(error).toHaveBeenCalled();
  expect([await db.select().from(calls), await db.select().from(clients)].map((r) => r.length)).toEqual([0, 1]);
});
