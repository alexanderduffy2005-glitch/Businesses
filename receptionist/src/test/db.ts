import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import fs from 'node:fs/promises';
import { afterEach, inject } from 'vitest';
import * as schema from '@/db/schema';
import type { Db } from '@/db/client';

let template: Promise<Blob> | null = null;
const load = async () => new Blob([await fs.readFile(inject('dbTemplate'))]);

// Each database takes a lot of memory, so close it with its test: a long file could otherwise use gigabytes.
const open: PGlite[] = [];
afterEach(async () => { await Promise.all(open.splice(0).map((c) => c.close())); });

/** A fresh, fully migrated in-memory Postgres for one test (a copy of the one global-setup.ts migrates). */
export async function createTestDb(): Promise<Db> {
  return openDb(await (template ??= load()));
}

function openDb(loadDataDir: Blob): Db {
  const client = new PGlite({ loadDataDir });
  open.push(client);
  return drizzle(client, { schema }) as unknown as Db;
}

/** A second database holding what this one holds now, like a restored backup. */
export async function copyDb(db: Db): Promise<Db> {
  return openDb(await (db as unknown as { $client: PGlite }).$client.dumpDataDir('none'));
}

/** Makes every write to one row fail, to show that a bad row cannot hold up the others. */
export async function breakRow(db: Db, table: string, column: string, value: string): Promise<void> {
  const fn = `break_${table}`;
  await db.execute(sql.raw(`create function ${fn}() returns trigger language plpgsql as $$ begin
    if new.${column}::text = '${value}' then raise exception 'this row is broken'; end if; return new; end $$`));
  await db.execute(sql.raw(`create trigger ${fn} before insert or update on ${table} for each row execute function ${fn}()`));
}
