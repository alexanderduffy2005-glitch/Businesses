import { sql, type SQL } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDb } from '@/test/db';
import type { Db } from '@/db/client';
import { businesses, clients } from '@/db/schema';

const rows = async (db: Db, q: SQL) => ((await db.execute(q)) as unknown as { rows: unknown[] }).rows;

describe('schema', () => {
  it('rejects a duplicate client phone within one business but allows it across businesses', async () => {
    const db = await createTestDb();
    const [a, b] = await db.insert(businesses).values([{ name: 'A', slug: 'a' }, { name: 'B', slug: 'b' }]).returning();
    await db.insert(clients).values({ businessId: a.id, name: 'Emma', phone: '+447700900123' });
    await expect(db.insert(clients).values({ businessId: a.id, name: 'Em', phone: '+447700900123' })).rejects.toThrow();
    await expect(db.insert(clients).values({ businessId: b.id, name: 'Emma', phone: '+447700900123' })).resolves.toBeDefined();
  });

  it('a new business starts in practice', async () => {
    const db = await createTestDb();
    const [b] = await db.insert(businesses).values({ name: 'New', slug: 'new' }).returning();
    expect(b.stage).toBe('practice');
  });

  it('every table is closed to the public way in', async () => {
    const db = await createTestDb();
    const open = await rows(db, sql`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
    expect(open).toEqual([]);
  });

  it('an outsider sees nothing, even if someone lets them at the tables', async () => {
    const db = await createTestDb();
    const [a] = await db.insert(businesses).values({ name: 'A', slug: 'a' }).returning();
    await db.insert(clients).values({ businessId: a.id, name: 'Emma', phone: '+447700900123' });
    await db.execute(sql`create role anon`);
    await db.execute(sql`grant select on all tables in schema public to anon`);
    await db.execute(sql`set role anon`);
    expect(await rows(db, sql`select * from clients`)).toEqual([]);
    await db.execute(sql`reset role`);
    expect(await rows(db, sql`select * from clients`)).toHaveLength(1);
  });
});
