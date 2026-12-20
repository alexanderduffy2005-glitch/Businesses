// Usage: npm run summaries:retry — copies missed call recordings and writes job sheets for ended calls still waiting for one.
import { connect } from '../src/db/connect';
import { retryPendingSummaries, defaultWriter } from '../src/core/voice/job-sheet';
import { retryMissingRecordings, LocalRecordingStore, recordingsDir } from '../src/core/voice/recordings';

async function main() {
  const db = await connect();
  const r = await retryMissingRecordings(db, new LocalRecordingStore(recordingsDir()));
  console.log(`Copied ${r} recording${r === 1 ? '' : 's'}.`);
  const n = await retryPendingSummaries(db, defaultWriter());
  console.log(`Wrote ${n} job sheet${n === 1 ? '' : 's'}.`);
  process.exit(0);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
