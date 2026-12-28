import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { businesses, company } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import type { SessionUser } from './access';
import { createBusiness } from './setup';
import { addApproved, callBacksAllowed, listApproved, mayReach, removeApproved, setStage } from './stage';

const founder: SessionUser = { id: 'f', role: 'founder', businessId: null };
let db: Db, id: string;
beforeEach(async () => { db = await createTestDb(); id = (await seedSalon(db)).biz.id; });
const PRACTICE = { stage: 'practice' as const }, LIVE = { stage: 'live' as const };

describe('the approved list', () => {
  it('knows people however their number or email is written', async () => {
    await addApproved(db, founder, { name: 'Alex', mobile: '07700 900123', email: 'Alex@Example.com ' });
    await addApproved(db, founder, { name: 'Sam', mobile: '', email: 'sam@example.com' });
    expect((await listApproved(db)).map((a) => [a.name, a.mobile, a.email])).toEqual([['Alex', '+447700900123', 'alex@example.com'], ['Sam', null, 'sam@example.com']]);
    for (const to of ['+447700900123', '07700 900123', 'alex@example.com', 'ALEX@example.com']) expect(await mayReach(db, PRACTICE, to), to).toBe(true);
    for (const to of ['+447700900124', 'evil@example.com', '', 'withheld']) expect(await mayReach(db, PRACTICE, to), to).toBe(false);
    expect(await mayReach(db, LIVE, '+447700900124')).toBe(true);
  });
  it('needs a way to reach them, and has each person once', async () => {
    await expect(addApproved(db, founder, { name: 'X', mobile: '', email: '' })).rejects.toThrow('Add a phone number or an email address');
    await expect(addApproved(db, founder, { name: 'X', mobile: '12', email: '' })).rejects.toThrow('not a valid UK number');
    await expect(addApproved(db, founder, { name: 'X', mobile: '', email: 'nope' })).rejects.toThrow('Enter a valid email');
    await addApproved(db, founder, { name: 'Alex', mobile: '07700900123', email: '' });
    await expect(addApproved(db, founder, { name: 'Again', mobile: '+447700900123', email: '' })).rejects.toThrow('already on the list');
    const [a] = await listApproved(db);
    await removeApproved(db, founder, a.id);
    expect(await mayReach(db, PRACTICE, '07700900123')).toBe(false);
  });
  it('is the founder’s alone', async () => {
    for (const role of ['owner', 'staff'] as const) {
      const u: SessionUser = { id: 'x', role, businessId: id };
      await expect(addApproved(db, u, { name: 'X', mobile: '07700900123', email: '' })).rejects.toThrow();
      await expect(removeApproved(db, u, crypto.randomUUID())).rejects.toThrow();
      await expect(setStage(db, u, id, 'live')).rejects.toThrow();
    }
  });
});

describe('practice and live', () => {
  it('a new business starts in practice; the founder can go live, and back', async () => {
    expect((await createBusiness(db, founder, { name: 'New' })).stage).toBe('practice');
    const stage = async () => (await db.select().from(businesses).where(eq(businesses.id, id)))[0].stage;
    await setStage(db, founder, id, 'practice');
    expect(await stage()).toBe('practice');
    await setStage(db, founder, id, 'live');
    expect(await stage()).toBe('live');
    await expect(setStage(db, founder, crypto.randomUUID(), 'live')).rejects.toThrow();
  });
  it('ringing people back is for practice, until a solicitor has agreed', async () => {
    expect(await callBacksAllowed(db, PRACTICE)).toBe(true);
    expect(await callBacksAllowed(db, LIVE)).toBe(false);
    await db.insert(company).values({ id: 1, name: 'Me', callBacksAgreedOn: '2027-01-02' });
    expect(await callBacksAllowed(db, LIVE)).toBe(true);
  });
});
