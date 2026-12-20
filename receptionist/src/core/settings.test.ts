import { describe, it, expect } from 'vitest';
import { createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import { getSettings } from './settings';

describe('getSettings', () => {
  it('returns staff with their services and hours, sorted', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const r = await getSettings(db, s.biz.id);
    expect(r.staff.map((x) => x.name)).toEqual(['Sarah', 'James']);
    expect(r.staff[0].serviceIds).toEqual([s.cut.id]);
    expect(r.staff[0].hours).toHaveLength(5);
    expect(r.openingHours[0]).toEqual({ weekday: 0, opens: '09:00', closes: '17:00' });
    expect(r.services.map((x) => x.name)).toEqual(['Beard trim', 'Cut & colour']);
  });
});
