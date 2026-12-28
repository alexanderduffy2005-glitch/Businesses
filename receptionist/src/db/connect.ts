import path from 'node:path';
import type { PoolConfig } from 'pg';
import { need, type Env } from '../core/env';
import { scrubConsole } from '../core/log';
import * as schema from './schema';
import type { Db } from './client';

/** How to reach the real database. It must prove it is ours, and only the real app may open it. */
export function poolConfig(env: Env): PoolConfig {
  let url: URL;
  try { url = new URL(need(env, 'DATABASE_URL')); } catch (e) {
    throw e instanceof TypeError ? new Error('DATABASE_URL is not a database address') : e; // its own message would show the password
  }
  // Settings in the address would win over ours.
  for (const k of [...url.searchParams.keys()]) if (/^ssl/i.test(k) || k === 'uselibpqcompat') url.searchParams.delete(k);
  // Five, because one copy of the app answers several requests at once and a caller must not wait behind a report.
  const pool = { connectionString: url.href, max: 5, connectionTimeoutMillis: 5000, idleTimeoutMillis: 5000 };
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return { ...pool, ssl: false };
  if ((env.VERCEL_ENV && env.VERCEL_ENV !== 'production') || env.NODE_ENV === 'development') throw new Error('Test copies must not use the live database');
  return { ...pool, ssl: { ca: need(env, 'DATABASE_CA').replace(/\\n/g, '\n'), rejectUnauthorized: true } };
}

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
  const pool = new Pool(poolConfig(process.env));
  pool.on('error', (e) => console.error('a resting database connection was dropped', e)); // unheard, it would stop the app
  return drizzle(pool, { schema }) as unknown as Db;
}
