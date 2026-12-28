// Usage: npm run after-restore — run once after restoring a backup of the database, before turning real messages back on.
import { connect } from '../src/db/connect';
import { getStore } from '../src/core/stores';
import { applyAfterRestore } from '../src/core/privacy/deletion-list';

async function main() {
  const r = await applyAfterRestore(await connect(), getStore(), new Date());
  console.log(`Deleted again: ${r.people} people and ${r.businesses} businesses.`);
  console.log(`Stopped: ${r.messagesStopped} messages and ${r.callBacksStopped} call-backs that were waiting when the backup was made.`);
  console.log('Now check each business\'s logins. Any login or password changed since the backup is back to how it was.');
  process.exit(0);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
