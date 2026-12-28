import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import fs from 'node:fs/promises';
import { inject } from 'vitest';
import * as schema from '@/db/schema';
import type { Db } from '@/db/client';

let template: Promise<Blob> | null = null;
const load = async () => new Blob([await fs.readFile(inject('dbTemplate'))]);

/** A fresh, fully migrated in-memory Postgres for one test (a copy of the one global-setup.ts migrates). */
export async function createTestDb(): Promise<Db> {
  const client = new PGlite({ loadDataDir: await (template ??= load()) });
  return drizzle(client, { schema }) as unknown as Db;
}
