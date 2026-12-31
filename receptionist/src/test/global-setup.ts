import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext { dbTemplate: string }
}

/** Runs every migration once per test run; each test then loads its own copy, which is far quicker than migrating again. */
export default async function setup(project: TestProject) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'receptionist-test-'));
  const client = new PGlite();
  await migrate(drizzle(client), { migrationsFolder: path.resolve(__dirname, '../../drizzle') });
  const file = path.join(dir, 'migrated.tar');
  await fs.writeFile(file, Buffer.from(await (await client.dumpDataDir('none')).arrayBuffer()));
  await client.close();
  project.provide('dbTemplate', file);
  return () => fs.rm(dir, { recursive: true, force: true });
}
