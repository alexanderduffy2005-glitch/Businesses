import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';

/** Every place in the database holding this text, as "table.column". Looks everywhere, so a table added later is covered too. */
export async function findText(db: Db, text: string): Promise<string[]> {
  const cols = (await db.execute(sql`select table_name as t, column_name as c from information_schema.columns where table_schema = 'public' order by 1, 2`)) as unknown as { rows: { t: string; c: string }[] };
  const found: string[] = [];
  for (const { t, c } of cols.rows) {
    const r = (await db.execute(sql`select 1 from ${sql.identifier(t)} where ${sql.identifier(c)}::text ilike ${`%${text}%`} limit 1`)) as unknown as { rows: unknown[] };
    if (r.rows.length) found.push(`${t}.${c}`);
  }
  return found;
}
