import { describe, it, expect } from 'vitest';
import { createTestDb } from './db';
import { businesses } from '@/db/schema';

describe('createTestDb', () => {
  it('creates an isolated migrated database', async () => {
    const a = await createTestDb();
    const b = await createTestDb();
    await a.insert(businesses).values({ name: 'A', slug: 'a' });
    expect(await a.select().from(businesses)).toHaveLength(1);
    expect(await b.select().from(businesses)).toHaveLength(0);
  });
});
