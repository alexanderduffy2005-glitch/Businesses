// Plays a scripted call against a running copy of the app, as Vapi would send it.
// Usage: npm run sim-call -- <scenario> [--url http://localhost:3000] [--to +441632960001] [--slug demo-salon]
// With no scenario it lists them. Needs VAPI_WEBHOOK_SECRET to match the server's.
import { randomUUID } from 'node:crypto';
import { scenarios as all } from '../src/voice/scenarios';
import { playScenario } from '../src/voice/sim';

/** Calls we make need a call-back to belong to, so they only run in the tests. */
const scenarios = all.filter((s) => !s.outbound);

function flag(name: string, fallback: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const name = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : null;
  const s = scenarios.find((x) => x.name === name);
  if (!s) {
    if (name) console.error(`No scenario called "${name}".\n`);
    console.log('Scenarios:');
    for (const x of scenarios) console.log(`  ${x.name.padEnd(24)} ${x.description}`);
    process.exit(name ? 1 : 0);
  }
  const secret = process.env.VAPI_WEBHOOK_SECRET;
  if (!secret) throw new Error('Set VAPI_WEBHOOK_SECRET to the value the server uses.');
  const url = flag('url', 'http://localhost:3000').replace(/\/$/, '');
  const send = (body: unknown, key: string) => fetch(`${url}/api/voice/vapi`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-vapi-secret': key }, body: JSON.stringify(body),
  });
  const played = await playScenario(s, send, { providerCallId: `sim-${randomUUID()}`, to: flag('to', '+441632960001'), secret, startedAt: new Date() });

  console.log(`${s.name}: ${s.description}\n`);
  for (const p of played) {
    const body = p.body as { results?: { name: string; result?: string; error?: string }[]; error?: string; assistant?: unknown } | null;
    if (p.status !== 200) console.log(`  HTTP ${p.status}`);
    else if (body?.assistant) console.log('  answered the call');
    else if (body?.error) console.log(`  ${body.error}`);
    for (const r of body?.results ?? []) console.log(`  ${r.name}: ${(r.error ?? r.result ?? '').split('\n')[0]}`);
  }
  console.log(`\nThe call is at the top of ${url}/b/${flag('slug', 'demo-salon')}/calls (the job sheet appears once it is written).`);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
