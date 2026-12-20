// Usage: npm run summaries:retry — writes job sheets for ended calls that are still waiting for one.
import { connect } from '../src/db/connect';
import { retryPendingSummaries, defaultWriter } from '../src/core/voice/job-sheet';

async function main() {
  const db = await connect();
  const n = await retryPendingSummaries(db, defaultWriter());
  console.log(`Wrote ${n} job sheet${n === 1 ? '' : 's'}.`);
  process.exit(0);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
