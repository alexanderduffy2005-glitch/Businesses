/** The run that happens every minute: sends whatever is due, and finishes off calls. Running it twice at once is safe. */
import type { Db } from '@/db/client';
import { tellFounder } from '../alerts';
import { queueBillingNotices } from '../billing/notices';
import type { Payments } from '../billing/payments';
import { closePeriods, rollPeriods, sendExtras } from '../billing/periods';
import { findProblems, noteRun } from '../health';
import { cleanUpIfDue } from '../privacy/retention';
import { read, type Now } from '../run';
import { checkSecret } from '../secret';
import { voiceModel } from '../voice/agent-config';
import { closeStuckCalls } from '../voice/call-lifecycle';
import { retryPendingSummaries, type JobSheetWriter } from '../voice/job-sheet';
import { retryMissingRecordings, type RecordingStore } from '../voice/recordings';
import { startCallbacks } from './callbacks';
import { processOutbox } from './queue';
import { queueReminders, queueWeeklyReports } from './scheduled';
import { sendDue } from './send';
import type { Senders } from './types';

/** The store, senders and payments are opened here, not before: one that is set up wrongly must stop only what needs it. */
export type TickDeps = { db: Db; now: Now; writer: JobSheetWriter; store: () => RecordingStore; fetchFn: typeof fetch; senders: () => Senders; payments: () => Payments };
export type TickResult = {
  stuckCalls: number; jobSheets: number; recordings: number; events: number; reminders: number; reports: number;
  sent: number; failed: number; skipped: number; callBacks: number;
  /** Billing months started or added up, and emails about them. */
  billing: number; extras: number;
  /** Things removed by the nightly clean-up. */
  cleanedUp: number;
  /** Problems the founder was emailed about. */
  alerts: number;
  /** The parts that failed; the rest still ran. */
  errors: string[];
};

export async function runTick(d: TickDeps): Promise<TickResult> {
  const baseUrl = process.env.PUBLIC_BASE_URL;
  if (!baseUrl) throw new Error('PUBLIC_BASE_URL is not set'); // messages would carry broken links
  const { db, now } = d;
  const errors: string[] = [];
  const part = async <T>(name: string, run: () => Promise<T>, otherwise: T): Promise<T> => {
    try { return await run(); } catch (e) {
      console.error(`notify: ${name} failed`, e);
      errors.push(name);
      return otherwise;
    }
  };
  const at = () => read(now);
  const senders = await part('messages', async () => d.senders(), null);
  const messages = { events: 0, sent: 0, failed: 0, skipped: 0 };
  const send = async () => {
    messages.events += await part('events', () => processOutbox(db, at()), 0);
    if (!senders) return; // what is due waits until they are put right
    const r = await part('messages', () => sendDue(db, senders, now, baseUrl), { sent: 0, failed: 0, skipped: 0 });
    messages.sent += r.sent; messages.failed += r.failed; messages.skipped += r.skipped;
  };
  const stuckCalls = await part('stuckCalls', () => closeStuckCalls(db, at()), 0);
  const reminders = await part('reminders', () => queueReminders(db, at()), 0);
  const reports = await part('reports', () => queueWeeklyReports(db, at()), 0);
  const billing = await part('billing', async () => (await rollPeriods(db, at())) + (await closePeriods(db, at())) + (await queueBillingNotices(db, at())), 0);
  await send();
  const callBacks = !senders ? 0 : await part('callBacks', () => startCallbacks(db, senders.dialler, now, {
    baseUrl, secret: process.env.VAPI_WEBHOOK_SECRET ?? '', model: voiceModel(),
  }), 0);
  // These wait on other companies' servers, so they come last: a slow one must not hold up what is ready to go.
  const jobSheets = await part('jobSheets', () => retryPendingSummaries(db, d.writer), 0);
  if (jobSheets) await send();
  const extras = await part('extras', () => sendExtras(db, d.payments(), at()), 0);
  const recordings = await part('recordings', async () => retryMissingRecordings(db, d.store(), d.fetchFn, { now: at() }), 0);
  const cleanedUp = await part('cleanedUp', async () => cleanUpIfDue(db, d.store(), at()), 0);
  const alerts = !senders ? 0 : await part('alerts', async () => tellFounder(db, senders.email, await findProblems(db, at()), baseUrl, at()), 0);
  await part('health', () => noteRun(db, errors, at()), undefined); // last, so it shows if the alerts themselves fail
  return { stuckCalls, jobSheets, recordings, reminders, reports, ...messages, callBacks, billing, extras, cleanedUp, alerts, errors };
}

/** POST /api/notify with "Authorization: Bearer <NOTIFY_SECRET or CRON_SECRET>": runs once, and answers 500 if any part failed. */
export async function handleNotify(req: Request, deps: () => Promise<TickDeps>): Promise<Response> {
  const sent = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? null;
  // The host's own timer always sends CRON_SECRET.
  if (![process.env.NOTIFY_SECRET, process.env.CRON_SECRET].some((s) => checkSecret(sent, s))) return new Response('Unauthorized', { status: 401 });
  try {
    const result = await runTick(await deps());
    return Response.json(result, { status: result.errors.length ? 500 : 200 });
  } catch (e) {
    console.error('notify: could not run', e);
    return Response.json({ errors: [e instanceof Error ? e.message : 'unknown'] }, { status: 500 });
  }
}
