/** The owner's job sheet for a call: what the customer wants, what needs doing, where and when. */
import Anthropic from '@anthropic-ai/sdk';
import { betaStandardSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/standard-schema';
import { and, asc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { cut, each } from '../run';
import { z } from 'zod';
import type { Db } from '@/db/client';
import {
  bookings, businesses, calls, clients, inboxItems, outbox, services, staff, type JobSheet, type TranscriptLine,
} from '@/db/schema';
import type { CallOutcome } from '../calls';
import { OUTCOME_LABELS } from '../calls';
import { spokenTime } from '../time';
import { NO_REPORT } from './call-lifecycle';

export const MAX_SUMMARY_ATTEMPTS = 3;
const NO_REPORT_FACT = 'The phone service did not report how this call ended.';

export const jobSheetSchema = z.object({
  headline: z.string().max(120).describe('One line: what, who, when, where. e.g. "Boiler leak, Mrs Patel, quote visit Tue 10:00, SW4 7QR"'),
  wants: z.string().describe('What the customer wants, in their terms, a short paragraph'),
  todo: z.array(z.string()).max(10).describe('Checklist of what the owner needs to do or prepare'),
  where: z.string().nullable().describe('Address or postcode when the job is at the customer’s place, else null'),
  when: z.string().nullable().describe('The booked time, or the time the customer wants, else null'),
  details: z.array(z.object({ label: z.string(), value: z.string() })).max(15).describe('Answers and key facts the owner needs'),
  promised: z.array(z.string()).max(10).describe('Anything the agent told the caller would happen'),
  urgency: z.enum(['normal', 'soon', 'urgent']),
  resolved: z.boolean().describe('True if the caller got what they rang for, or what they wanted was booked or noted. False if they left before that.'),
}) satisfies z.ZodType<JobSheet>;

export type JobSheetInput = {
  businessName: string; transcript: TranscriptLine[]; outcome: CallOutcome; facts: string[];
  client: { name: string; phone: string; address: string | null } | null;
};
export interface JobSheetWriter { write(input: JobSheetInput): Promise<JobSheet> }

const SYSTEM = [
  'You write the job sheet a busy UK small-business owner reads after their AI receptionist takes a call.',
  'Use only the transcript and the facts. The facts are what the system actually did and are always right: if the transcript disagrees, follow the facts.',
  'Be specific and practical: the owner must be able to act without listening to the call. Never invent details.',
  'Do not interpret health information: quote any reason for visit briefly, as the caller said it.',
  'Use British English. Set "where" to null when the service happens at the business.',
].join('\n');

export class ClaudeJobSheetWriter implements JobSheetWriter {
  // Long enough for any call, and short enough not to hold up the rest.
  constructor(private client: Anthropic = new Anthropic({ timeout: 60_000, maxRetries: 1 })) {}
  async write(input: JobSheetInput): Promise<JobSheet> {
    const res = await this.client.beta.messages.parse({
      model: 'claude-opus-5-5',
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: `Write the job sheet for this call.\n\n${JSON.stringify(input, null, 2)}` }],
      output_config: { effort: 'medium', format: betaStandardSchemaOutputFormat(jobSheetSchema) },
    });
    if (res.stop_reason === 'refusal') throw new Error('The model refused to write this job sheet');
    if (!res.parsed_output) throw new Error('The model did not return a job sheet');
    return res.parsed_output as JobSheet;
  }
}

/** A factual job sheet built from what the server did, with no AI. Used when no API key is set. */
export class BasicJobSheetWriter implements JobSheetWriter {
  async write(i: JobSheetInput): Promise<JobSheet> {
    const who = i.client?.name && i.client.name !== 'Unknown caller' ? i.client.name : 'Caller';
    const main = i.facts[0] ?? `${OUTCOME_LABELS[i.outcome]} call`;
    const said = i.transcript.filter((t) => t.speaker === 'caller').map((t) => t.text).join(' ');
    const last = i.transcript.at(-1);
    const leftHanging = last?.speaker === 'agent' && last.text.trim().endsWith('?');
    return {
      headline: cut(`${who}: ${main}`, 120),
      wants: cut(said, 600) || 'No details given.',
      todo: i.facts.filter((f) => /^(Message|Lead|Callback)/.test(f)).map((f) => `Follow up: ${f}`),
      where: i.client?.address ?? null,
      when: null,
      details: i.facts.filter((f) => f.startsWith('Caller answer: ')).map((f) => {
        const [label, ...rest] = f.slice('Caller answer: '.length).split(' = ');
        return { label, value: rest.join(' = ') };
      }),
      promised: [],
      urgency: 'normal',
      resolved: i.facts.some((f) => f !== NO_REPORT_FACT) || (said !== '' && !leftHanging),
    };
  }
}

export function defaultWriter(): JobSheetWriter {
  return process.env.ANTHROPIC_API_KEY ? new ClaudeJobSheetWriter() : new BasicJobSheetWriter();
}

/** The transcript plus plain-English facts of every action the server took during the call. */
export async function buildJobSheetInput(db: Db, callId: string): Promise<JobSheetInput> {
  const [row] = await db.select({ call: calls, businessName: businesses.name })
    .from(calls).innerJoin(businesses, eq(businesses.id, calls.businessId)).where(eq(calls.id, callId));
  const c = row.call;
  const facts: string[] = [];
  const bookingIds = c.actions.flatMap((a) => ('bookingId' in a ? [a.bookingId] : []));
  const bookingRows = bookingIds.length ? await db.select({ b: bookings, service: services.name, staffName: staff.name })
    .from(bookings).innerJoin(services, eq(services.id, bookings.serviceId)).innerJoin(staff, eq(staff.id, bookings.staffId))
    .where(and(eq(bookings.businessId, c.businessId), inArray(bookings.id, bookingIds))) : [];
  const itemIds = c.actions.flatMap((a) => ('inboxItemId' in a ? [a.inboxItemId] : []));
  const items = itemIds.length ? await db.select().from(inboxItems).where(and(eq(inboxItems.businessId, c.businessId), inArray(inboxItems.id, itemIds))) : [];
  let clientId = c.clientId;
  for (const a of c.actions) {
    if (a.kind === 'error') { facts.push(`The system had a problem during the call (${a.tool}).`); continue; }
    if ('bookingId' in a) {
      const r = bookingRows.find((x) => x.b.id === a.bookingId);
      if (!r) continue;
      clientId ??= r.b.clientId;
      const verb = a.kind === 'booked' ? 'Booked' : a.kind === 'rescheduled' ? 'Moved' : 'Cancelled';
      facts.push(`${verb} ${r.service} with ${r.staffName}, ${spokenTime(r.b.startsAt)}`);
      if (r.b.clientNotes) facts.push(`Booking notes: ${r.b.clientNotes}`);
      for (const [k, v] of Object.entries(r.b.callerAnswers)) facts.push(`Caller answer: ${k} = ${v}`);
    } else {
      const it = items.find((x) => x.id === a.inboxItemId);
      if (!it) continue;
      clientId ??= it.clientId;
      const label = a.kind === 'message' ? 'Message saved' : a.kind === 'lead' ? 'Lead saved' : 'Callback requested';
      facts.push(`${label}: ${it.body}${it.data.bestTime ? ` (best time: ${it.data.bestTime})` : ''}`);
      for (const [k, v] of Object.entries(it.data)) if (k !== 'bestTime' && k !== 'name') facts.push(`Caller answer: ${k} = ${v}`);
    }
  }
  if (c.endedReason === NO_REPORT) facts.push(NO_REPORT_FACT);
  const [client] = clientId ? await db.select().from(clients).where(eq(clients.id, clientId)) : [];
  return {
    businessName: row.businessName,
    transcript: c.transcript ?? [],
    outcome: c.outcome ?? 'faq',
    facts,
    client: client ? { name: client.name, phone: client.phone, address: client.address } : null,
  };
}

/** How long a writer may hold a call before another run may take it over (the first is assumed to have died). */
export const SUMMARY_LEASE_MS = 10 * 60_000;

/** Writes and stores one call's job sheet. Claims the call first, so two runs never both write it. */
export async function summariseCall(db: Db, callId: string, writer: JobSheetWriter): Promise<'done' | 'failed' | 'skipped'> {
  const stale = new Date(Date.now() - SUMMARY_LEASE_MS);
  const [claimed] = await db.update(calls).set({ summaryAttempts: sql`${calls.summaryAttempts} + 1`, summaryStatus: 'pending', summaryClaimedAt: new Date() })
    .where(and(eq(calls.id, callId), inArray(calls.summaryStatus, ['pending', 'failed']), lt(calls.summaryAttempts, MAX_SUMMARY_ATTEMPTS),
      or(isNull(calls.summaryClaimedAt), lt(calls.summaryClaimedAt, stale))))
    .returning({ id: calls.id, businessId: calls.businessId, attempts: calls.summaryAttempts });
  if (!claimed) return 'skipped';
  try {
    return await storeSheet(db, claimed, await writer.write(await buildJobSheetInput(db, callId)));
  } catch (e) {
    console.error(`job sheet for call ${callId} failed`, e);
    if (claimed.attempts >= MAX_SUMMARY_ATTEMPTS) return storePlainSheet(db, claimed);
    await db.update(calls).set({ summaryStatus: 'failed', summaryClaimedAt: null }).where(and(eq(calls.id, callId), eq(calls.summaryStatus, 'pending')));
    return 'failed';
  }
}

type Claimed = { id: string; businessId: string };

/** Saves the sheet and queues the owner's messages, once per call. Inbox items keep the caller's own words: staff can read
 *  the inbox, and a job sheet can hold call details. */
async function storeSheet(db: Db, call: Claimed, sheet: JobSheet): Promise<'done' | 'skipped'> {
  return db.transaction(async (tx) => {
    const rows = await tx.update(calls).set({
      jobSheet: sheet, summary: sheet.headline, summaryStatus: 'done', summaryClaimedAt: null,
      // Someone who hung up after getting their answer did not "hang up" on us.
      ...(sheet.resolved ? { outcome: sql`case when ${calls.outcome} = 'abandoned' then 'faq' else ${calls.outcome} end` } : {}),
    }).where(and(eq(calls.id, call.id), eq(calls.summaryStatus, 'pending'))).returning({ id: calls.id });
    if (!rows.length) return 'skipped';
    await tx.insert(outbox).values({ businessId: call.businessId, kind: 'call.summarised', payload: { callId: call.id } });
    return 'done';
  });
}

/** The factual sheet, for when the AI could not write one: the owner still needs to hear about the call. */
const storePlainSheet = async (db: Db, call: Claimed) =>
  storeSheet(db, call, await new BasicJobSheetWriter().write(await buildJobSheetInput(db, call.id)));

/** Summarises ended calls still waiting for a job sheet, until its time is up. Returns how many were written. */
export async function retryPendingSummaries(db: Db, writer: JobSheetWriter, { budgetMs = 60_000 } = {}): Promise<number> {
  const stopAt = Date.now() + budgetMs;
  const rows = await db.select({ id: calls.id }).from(calls)
    .where(and(eq(calls.status, 'ended'), inArray(calls.summaryStatus, ['pending', 'failed']), lt(calls.summaryAttempts, MAX_SUMMARY_ATTEMPTS)))
    .orderBy(asc(calls.summaryAttempts), asc(calls.startedAt));
  let done = 0;
  await each('job sheet for call', rows, async (r) => { if (Date.now() < stopAt && (await summariseCall(db, r.id, writer)) === 'done') done++; });
  // The last try died part way: nobody else will write these.
  const dead = await db.select({ id: calls.id, businessId: calls.businessId }).from(calls).where(and(
    eq(calls.status, 'ended'), eq(calls.summaryStatus, 'pending'), gte(calls.summaryAttempts, MAX_SUMMARY_ATTEMPTS),
    lt(calls.summaryClaimedAt, new Date(Date.now() - SUMMARY_LEASE_MS)),
  ));
  await each('plain job sheet for call', dead, async (r) => { if ((await storePlainSheet(db, r)) === 'done') done++; });
  return done;
}
