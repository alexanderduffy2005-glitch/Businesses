import { describe, it, expect } from 'vitest';
import { createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import { closures } from '@/db/schema';
import { isOpenAt, loadOpening, nextOpenTime, type OpeningInput } from './opening';

const at = (s: string) => new Date(s);
const later = (d: Date, hours: number) => new Date(d.getTime() + hours * 3600_000);
const hours = [0, 1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: '09:00', closes: '17:00' })); // Mon–Sat
const open: OpeningInput = { hours, closures: [] };

describe('opening hours', () => {
  it('is open from the opening minute until the closing minute', () => {
    expect(isOpenAt(open, at('2027-01-04T08:59:59Z'))).toBe(false);
    expect(isOpenAt(open, at('2027-01-04T09:00:00Z'))).toBe(true);
    expect(isOpenAt(open, at('2027-01-04T16:59:59Z'))).toBe(true);
    expect(isOpenAt(open, at('2027-01-04T17:00:00Z'))).toBe(false);
    expect(isOpenAt(open, at('2027-01-10T12:00:00Z'))).toBe(false); // Sunday
  });

  it('finds the next opening', () => {
    const now = at('2027-01-04T10:07:00Z');
    expect(nextOpenTime(open, now, later(now, 48))).toEqual(now);
    const sat = at('2027-01-09T18:00:00Z');
    expect(nextOpenTime(open, sat, later(sat, 48))).toEqual(at('2027-01-11T09:00:00Z'));
    expect(nextOpenTime(open, sat, later(sat, 38))).toBeNull();
    expect(nextOpenTime({ hours: [], closures: [] }, now, later(now, 48))).toBeNull();
  });

  it('skips a day the business is closed, and waits out a closure that ends mid-day', () => {
    const sat = at('2027-01-09T18:00:00Z');
    const monday = { startsAt: at('2027-01-11T00:00:00Z'), endsAt: at('2027-01-12T00:00:00Z') };
    expect(nextOpenTime({ hours, closures: [monday] }, sat, later(sat, 80))).toEqual(at('2027-01-12T09:00:00Z'));
    const morning = { startsAt: at('2027-01-11T00:00:00Z'), endsAt: at('2027-01-11T12:00:00Z') };
    expect(nextOpenTime({ hours, closures: [morning] }, sat, later(sat, 80))).toEqual(at('2027-01-11T12:00:00Z'));
  });

  it('keeps to UK time across both clock changes', () => {
    const sat = at('2027-03-27T18:00:00Z');
    expect(nextOpenTime(open, sat, later(sat, 48))).toEqual(at('2027-03-29T08:00:00Z')); // 09:00 BST
    const oct = at('2027-10-30T17:00:00Z');
    expect(nextOpenTime(open, oct, later(oct, 48))).toEqual(at('2027-11-01T09:00:00Z')); // 09:00 GMT
  });

  it('loads whole-business closures only', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const day = { startsAt: at('2027-01-11T00:00:00Z'), endsAt: at('2027-01-12T00:00:00Z') };
    await db.insert(closures).values([{ businessId: s.biz.id, staffId: s.sarah.id, ...day }, { businessId: s.biz.id, staffId: null, ...day }]);
    const o = await loadOpening(db, s.biz.id);
    expect(o.hours).toHaveLength(6);
    expect(o.hours[0]).toEqual({ weekday: 0, opens: '09:00', closes: '17:00' });
    expect(o.closures).toEqual([day]);
  });
});
