// Sends whatever is due: texts, emails, reminders, reports and call-backs. In this version everything goes to the Test outbox.
// Usage: npm run notify [-- --watch] [-- --url http://localhost:3000]
//   --watch  keep running, once a minute
//   --url    ask a running copy of the app to do it (needs NOTIFY_SECRET to match the server's)
import { connect } from '../src/db/connect';
import { getPayments } from '../src/core/billing/payments';
import { getSenders } from '../src/core/notify/senders';
import { runTick, type TickResult } from '../src/core/notify/tick';
import { defaultWriter } from '../src/core/voice/job-sheet';
import { LocalRecordingStore, recordingsDir } from '../src/core/voice/recordings';

const url = process.argv.includes('--url') ? process.argv[process.argv.indexOf('--url') + 1]?.replace(/\/+$/, '') : undefined;
const watch = process.argv.includes('--watch');

async function viaUrl(base: string): Promise<TickResult> {
  const secret = process.env.NOTIFY_SECRET;
  if (!secret) throw new Error('Set NOTIFY_SECRET to the value the server uses.');
  const res = await fetch(`${base}/api/notify`, { method: 'POST', headers: { authorization: `Bearer ${secret}` } });
  if (res.status === 401) throw new Error('The server refused the secret. Is NOTIFY_SECRET the same on both sides?');
  return await res.json() as TickResult;
}

async function direct(): Promise<() => Promise<TickResult>> {
  if (process.env.DATABASE_URL?.startsWith('pglite:')) {
    console.log('Note: the built-in test database can only be open in one program. If the app is running, use --url http://localhost:3000 instead.');
  }
  const db = await connect(), senders = getSenders(), writer = defaultWriter(), store = new LocalRecordingStore(recordingsDir());
  return () => runTick({ db, now: () => new Date(), writer, store, fetchFn: fetch, senders, payments: getPayments });
}

function report(r: TickResult) {
  const { errors, ...counts } = r;
  const did = Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ');
  console.log(`${new Date().toISOString()} ${did || 'nothing due'}${errors.length ? ` — FAILED: ${errors.join(', ')}` : ''}`);
}

async function main() {
  const run = url ? () => viaUrl(url) : await direct();
  if (!watch) {
    const r = await run();
    report(r);
    process.exit(r.errors.length ? 1 : 0);
  }
  for (;;) {
    const started = Date.now();
    try { report(await run()); } catch (e) { console.error(e instanceof Error ? e.message : e); }
    await new Promise((done) => setTimeout(done, Math.max(0, 60_000 - (Date.now() - started))));
  }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
