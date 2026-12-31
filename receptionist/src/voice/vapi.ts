/** The only file that knows Vapi's message shapes (from @vapi-ai/server-sdk 3.0 types). Everything else uses neutral events. */
import type { Db } from '@/db/client';
import { calls, type TranscriptLine } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
import { getSettings } from '@/core/settings';
import { checkSecret } from '@/core/secret';
import { buildAssistant, voiceModel } from '@/core/voice/agent-config';
import { startCall, getActiveCall, endCall, phoneLineState } from '@/core/voice/call-lifecycle';
import { runAction, type ActionResult } from '@/core/voice/actions';
import { summariseCall, type JobSheetWriter } from '@/core/voice/job-sheet';
import { copyRecording, type RecordingStore } from '@/core/voice/recordings';
import type { CallEnd, CallStart } from '@/core/voice/types';

export { checkSecret };

export type VoiceEvent =
  | { type: 'assistant-request'; start: CallStart }
  | { type: 'tool-calls'; start: CallStart; calls: { id: string; name: string; args: unknown }[] }
  | { type: 'end-of-call-report'; end: CallEnd }
  | { type: 'ignored' };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const date = (v: unknown) => { const d = typeof v === 'string' ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
/** Dollars, as millionths. */
const micros = (v: unknown) => (typeof v === 'number' && v >= 0 && v < 1000 ? Math.round(v * 1e6) : null);
const at = (o: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((v, k) => (isObj(v) ? v[k] : undefined), o);

function readStart(m: Obj): CallStart | null {
  const providerCallId = str(at(m, 'call', 'id'));
  const toNumber = str(at(m, 'phoneNumber', 'number')) ?? str(at(m, 'call', 'phoneNumber', 'number'));
  if (!providerCallId || !toNumber) return null;
  const fromNumber = str(at(m, 'customer', 'number')) ?? str(at(m, 'call', 'customer', 'number'));
  const startedAt = date(m.startedAt) ?? date(at(m, 'call', 'startedAt')) ?? (typeof m.timestamp === 'number' ? new Date(m.timestamp) : new Date());
  return { providerCallId, toNumber, fromNumber: fromNumber && fromNumber !== 'anonymous' ? fromNumber : null, startedAt };
}

function readTranscript(messages: unknown): TranscriptLine[] {
  if (!Array.isArray(messages)) return [];
  return messages.flatMap((x): TranscriptLine[] => {
    const text = str(at(x, 'message'));
    const role = at(x, 'role');
    if (!text) return [];
    if (role === 'user') return [{ speaker: 'caller', text }];
    if (role === 'bot' || role === 'assistant') return [{ speaker: 'agent', text }];
    return [];
  });
}

const parseArgs = (raw: unknown): unknown => {
  if (typeof raw !== 'string') return raw ?? {};
  try { return JSON.parse(raw); } catch { return raw; }
};

/** Null when the body is not a Vapi message we can act on. */
export function parseVapi(body: unknown): VoiceEvent | null {
  const m = at(body, 'message');
  if (!isObj(m) || typeof m.type !== 'string') return null;
  if (!['assistant-request', 'tool-calls', 'end-of-call-report'].includes(m.type)) return { type: 'ignored' };
  const start = readStart(m);
  if (!start) return null;
  if (m.type === 'assistant-request') return { type: 'assistant-request', start };
  if (m.type === 'tool-calls') {
    const list = Array.isArray(m.toolCallList) ? m.toolCallList : [];
    const calls = list.flatMap((c) => {
      const id = str(at(c, 'id')); const name = str(at(c, 'function', 'name'));
      return id && name ? [{ id, name, args: parseArgs(at(c, 'function', 'arguments')) }] : [];
    });
    return { type: 'tool-calls', start, calls };
  }
  return {
    type: 'end-of-call-report',
    end: {
      ...start,
      startedAt: date(m.startedAt) ?? start.startedAt,
      endedAt: date(m.endedAt) ?? date(at(m, 'call', 'endedAt')) ?? new Date(),
      endedReason: str(m.endedReason) ?? 'unknown',
      transcript: readTranscript(at(m, 'artifact', 'messages')),
      recordingUrl: str(at(m, 'artifact', 'recordingUrl')),
      phoneCompanyCallId: str(at(m, 'call', 'phoneCallProviderId')),
      costMicros: micros(m.cost),
    },
  };
}

export function toolResultsResponse(results: { id: string; name: string; r: ActionResult }[]) {
  return {
    results: results.map(({ id, name, r }) => r.ok
      ? { toolCallId: id, name, result: r.data === undefined ? r.say : `${r.say}\n${JSON.stringify(r.data)}` }
      : { toolCallId: id, name, error: r.error }),
  };
}

export type VoiceDeps = {
  db: Db; now: () => Date; writer: JobSheetWriter; store: RecordingStore; fetchFn: typeof fetch;
  /** Runs slow work after the response is sent (Next's `after`). */
  defer: (fn: () => Promise<void>) => void;
};

/** Read out to callers while the line is stopped. */
export const PAUSED_MESSAGE = "Sorry, we can't take your call right now. Please try again later.";
/** Read out to strangers who ring a line that is only for practice. */
export const PRACTICE_MESSAGE = "Hello. This is a practice line and isn't taking calls yet. Goodbye.";
const NOT_SET_UP = 'This number is not set up.';
/** Calls are cut off after 15 minutes, so from here the agent is told to finish. */
const WIND_UP_MS = 12 * 60_000;
const WIND_UP = 'This call must end soon. Finish up and say goodbye.';
const windUp = (r: ActionResult): ActionResult => (r.ok ? { ...r, say: `${r.say} ${WIND_UP}` } : { ...r, error: `${r.error} ${WIND_UP}` });
const json = (body: unknown, status = 200) => Response.json(body, { status });

async function previousResult(db: Db, callId: string, toolCallId: string): Promise<ActionResult | null> {
  const [row] = await db.select({ results: calls.toolResults }).from(calls).where(eq(calls.id, callId));
  return (row?.results[toolCallId] as ActionResult | undefined) ?? null;
}

export async function handleVoice(req: Request, deps: VoiceDeps): Promise<Response> {
  const secret = process.env.VAPI_WEBHOOK_SECRET;
  if (!checkSecret(req.headers.get('x-vapi-secret'), secret)) return new Response('Unauthorized', { status: 401 });
  let body: unknown;
  try { body = await req.json(); } catch { return new Response('Bad request', { status: 400 }); }
  const e = parseVapi(body);
  if (!e) return new Response('Bad request', { status: 400 });
  const { db } = deps;

  if (e.type === 'assistant-request') {
    const active = await startCall(db, e.start);
    if (!active) {
      const state = await phoneLineState(db, e.start.toNumber);
      return json({ error: state === 'stopped' ? PAUSED_MESSAGE : state === 'practice' ? PRACTICE_MESSAGE : NOT_SET_UP });
    }
    const base = (process.env.PUBLIC_BASE_URL ?? '').replace(/\/$/, '');
    const assistant = buildAssistant(await getSettings(db, active.businessId), deps.now(), {
      serverUrl: `${base}/api/voice/vapi`, secret: secret!, model: voiceModel(),
    });
    return json({ assistant });
  }

  if (e.type === 'tool-calls') {
    let active = null;
    try { active = await getActiveCall(db, e.start); } catch (err) { console.error('voice: could not open call', err); }
    const results = [];
    const late = !!active && deps.now().getTime() - active.call.startedAt.getTime() >= WIND_UP_MS;
    for (const c of e.calls) {
      let r: ActionResult;
      if (!active || active.call.erasedAt) r = { ok: false, error: NOT_SET_UP };
      else {
        // Vapi resends a request it thinks failed; answer a tool call it already made without running it again.
        const before = await previousResult(db, active.call.id, c.id);
        r = before ?? await runAction({ db, active, callerNumber: active.callerNumber, now: deps.now() }, c.name, c.args);
        if (!before) await db.update(calls).set({ toolResults: sql`${calls.toolResults} || ${JSON.stringify({ [c.id]: r })}::jsonb` })
          .where(eq(calls.id, active.call.id));
      }
      results.push({ id: c.id, name: c.name, r: late ? windUp(r) : r });
    }
    return json(toolResultsResponse(results));
  }

  if (e.type === 'end-of-call-report') {
    const ended = await endCall(db, e.end);
    if (ended?.firstEnd) {
      const callId = ended.call.id;
      const url = e.end.recordingUrl;
      deps.defer(async () => {
        if (url) await copyRecording(db, callId, url, deps.store, deps.fetchFn);
        await summariseCall(db, callId, deps.writer);
      });
    }
    return json({});
  }
  return json({});
}
