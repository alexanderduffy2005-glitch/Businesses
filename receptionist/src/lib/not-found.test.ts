import { describe, it, expect } from 'vitest';
import { createTestDb } from '@/test/db';
import { seedSalon, addBooking } from '@/test/fixtures';
import { getBooking } from '@/core/tenant';
import { orNotFound } from './not-found';

describe('orNotFound', () => {
  it("turns another business's booking into the page's 404", async () => {
    const db = await createTestDb();
    const a = await seedSalon(db, 'a');
    const b = await seedSalon(db, 'b');
    const inB = await addBooking(db, b, new Date('2027-01-05T09:00:00Z'));
    await expect(orNotFound(getBooking(db, a.biz.id, inB.id))).rejects.toMatchObject({ digest: expect.stringContaining('404') });
  });
});
