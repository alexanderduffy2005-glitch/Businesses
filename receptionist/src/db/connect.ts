import path from 'node:path';
import { scrubConsole } from '../core/log';
import * as schema from './schema';
import type { Db } from './client';

/**
 * The app's database. DATABASE_URL is a Postgres URL in production, or `pglite:<dir>` for local
 * development and end-to-end tests (an embedded Postgres stored in that folder, migrated on start).
 */
export async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const migrationsFolder = path.join(process.cwd(), 'drizzle');
  if (url.startsWith('pglite:')) {
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    const { migrate } = await import('drizzle-orm/pglite/migrator');
    const db = drizzle(new PGlite(url.slice('pglite:'.length)), { schema });
    await migrate(db, { migrationsFolder });
    return db as unknown as Db;
  }
  scrubConsole(); // scripts, too: this may be real people's data
  const { Pool } = await import('pg');
  const { drizzle } = await import('drizzle-orm/node-postgres');
  return drizzle(new Pool({ connectionString: url }), { schema }) as unknown as Db;
}
