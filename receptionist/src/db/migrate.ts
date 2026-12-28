import path from 'node:path';
import type { Env } from '../core/env';
import { poolConfig } from './connect';

/** Brings the database at MIGRATION_DATABASE_URL (or DATABASE_URL) up to date. */
export async function migrateDatabase(env: Env): Promise<void> {
  const { Pool } = await import('pg');
  const { drizzle } = await import('drizzle-orm/node-postgres');
  const { migrate } = await import('drizzle-orm/node-postgres/migrator');
  const pool = new Pool({ ...poolConfig({ ...env, DATABASE_URL: env.MIGRATION_DATABASE_URL || env.DATABASE_URL }), max: 1 });
  try { await migrate(drizzle(pool), { migrationsFolder: path.join(process.cwd(), 'drizzle') }); } finally { await pool.end(); }
}
