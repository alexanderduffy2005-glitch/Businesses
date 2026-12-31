// The host runs this to release a new version: the database first, then the app. If either fails, the old version stays up.
import { spawnSync } from 'node:child_process';
import { releaseSteps } from '../src/core/release';
import { migrateDatabase } from '../src/db/migrate';

async function main() {
  if (releaseSteps(process.env).migrate) {
    await migrateDatabase(process.env);
    console.log('The database is up to date.');
  }
  process.exit(spawnSync('npx', ['next', 'build'], { stdio: 'inherit' }).status ?? 1);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
