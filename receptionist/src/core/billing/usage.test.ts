import { describe, it, expect } from 'vitest';
import { createTestDb } from '@/test/db';
import { addCall, seedSalon } from '@/test/fixtures';
import { toMinutes, usedSeconds } from './usage';

describe('minutes used', () => {
  it('counts answered calls and answered call-backs, by when they started', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db), other = await seedSalon(db, 'other');
    const call = (startedAt: string, durationSeconds: number, opts = {}, biz = s.biz.id) => addCall(db, biz, null, { startedAt: new Date(startedAt), durationSeconds, ...opts });
    await call('2027-01-31T23:59:30Z', 100);
    await call('2027-02-01T00:00:00Z', 1000);
    await call('2026-12-31T23:59:59Z', 1000);
    await call('2027-01-10T10:00:00Z', 50, { direction: 'outbound', outcome: 'faq' });
    await call('2027-01-10T10:00:00Z', 20, { direction: 'outbound', outcome: 'no_answer' });
    await call('2027-01-10T10:00:00Z', 500, {}, other.biz.id);
    expect(await usedSeconds(db, s.biz.id, { startsOn: '2027-01-01', endsOn: '2027-02-01' })).toBe(150);
  });

  it('follows UK time when the clocks change', async () => {
    const db = await createTestDb();
    const { biz } = await seedSalon(db);
    await addCall(db, biz.id, null, { startedAt: new Date('2027-03-31T22:59:59Z'), durationSeconds: 7 });
    await addCall(db, biz.id, null, { startedAt: new Date('2027-03-31T23:00:00Z'), durationSeconds: 11 });
    expect(await usedSeconds(db, biz.id, { startsOn: '2027-03-01', endsOn: '2027-04-01' })).toBe(7);
    expect(await usedSeconds(db, biz.id, { startsOn: '2027-04-01', endsOn: '2027-05-01' })).toBe(11);
  });

  it('rounds up once', () => expect([0, 1, 60, 61, 18000].map(toMinutes)).toEqual([0, 1, 1, 2, 300]));
});
