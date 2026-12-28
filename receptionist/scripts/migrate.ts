// Usage: npm run db:migrate — brings the database up to date. Uses MIGRATION_DATABASE_URL, or DATABASE_URL if that is not set.
import { migrateDatabase } from '../src/db/migrate';

migrateDatabase(process.env).then(() => { console.log('The database is up to date.'); }, (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
