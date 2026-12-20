import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@/test/db';
import { businesses, calls } from '@/db/schema';

describe('voice schema', () => {
  it('rejects two businesses with the same phone number', async () => {
    const db = await createTestDb();
    await db.insert(businesses).values({ name: 'A', slug: 'a', phoneNumber: '+441632960001' });
    await expect(db.insert(businesses).values({ name: 'B', slug: 'b', phoneNumber: '+441632960001' })).rejects.toThrow();
  });

  it('allows a call with no outcome while in progress', async () => {
    const db = await createTestDb();
    const [b] = await db.insert(businesses).values({ name: 'A', slug: 'a' }).returning();
    const [c] = await db.insert(calls).values({
      businessId: b.id, fromNumber: '+447700900123', startedAt: new Date(), status: 'in_progress', outcome: null, providerCallId: 'v1',
    }).returning();
    const [row] = await db.select().from(calls).where(eq(calls.id, c.id));
    expect(row.outcome).toBeNull();
    expect(row.actions).toEqual([]);
    expect(row.summaryStatus).toBe('none');
  });

  it('rejects a duplicate providerCallId', async () => {
    const db = await createTestDb();
    const [b] = await db.insert(businesses).values({ name: 'A', slug: 'a' }).returning();
    const v = { businessId: b.id, fromNumber: 'withheld', startedAt: new Date(), providerCallId: 'v1' };
    await db.insert(calls).values(v);
    await expect(db.insert(calls).values(v)).rejects.toThrow();
  });
});
