import { describe, it, expect } from 'vitest';
import { createTestDb } from '@/test/db';
import { businesses, clients } from '@/db/schema';

describe('schema', () => {
  it('rejects a duplicate client phone within one business but allows it across businesses', async () => {
    const db = await createTestDb();
    const [a, b] = await db.insert(businesses).values([{ name: 'A', slug: 'a' }, { name: 'B', slug: 'b' }]).returning();
    await db.insert(clients).values({ businessId: a.id, name: 'Emma', phone: '+447700900123' });
    await expect(db.insert(clients).values({ businessId: a.id, name: 'Em', phone: '+447700900123' })).rejects.toThrow();
    await expect(db.insert(clients).values({ businessId: b.id, name: 'Emma', phone: '+447700900123' })).resolves.toBeDefined();
  });
});
