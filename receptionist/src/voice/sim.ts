/** Simulated phone calls: turn a scripted conversation into the messages Vapi would send, and play them. */
import type { ToolName } from '@/core/voice/types';
import { addDays, localDate } from '@/core/time';
import { TZDate } from '@date-fns/tz';
import { TIMEZONE } from '@/core/availability';

export type Turn =
  | { caller: string }
  | { agent: string }
  | { tool: ToolName; args: Record<string, unknown> | string }
  /** A pause where a test can change the world mid-call (e.g. someone else books the slot). */
  | { hook: string };

export type Scenario = {
  name: string; description: string;
  /** Caller ID; null = withheld. */
  from: string | null;
  /** The number dialled; defaults to the business's own. */
  to?: string;
  turns: Turn[];
  endedReason: 'assistant-ended-call' | 'customer-ended-call';
  /** Send this secret instead of the real one (the forged-request scenario). */
  secret?: string;
  /** We rang them: there is no ringing-in message, and it needs a call-back to belong to. */
  outbound?: true;
};

export type PlayContext = { providerCallId: string; to: string; secret: string; startedAt: Date; onHook?: (name: string) => Promise<void> };
export type Played = { status: number; body: unknown }[];
type Send = (body: unknown, secret: string) => Promise<Response>;

/** The n-th Monday–Friday after the call's UK date, as YYYY-MM-DD. */
export function workday(from: Date, n: number): string {
  let d = localDate(from);
  for (let left = n; left > 0;) {
    d = addDays(d, 1);
    const wd = new TZDate(`${d}T12:00:00`, TIMEZONE).getDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d;
}

/** Replaces {{key}} in tool arguments with values learnt earlier in the call (service ids, offered times, bookings). */
function fill(v: unknown, vars: Record<string, string>): unknown {
  if (typeof v === 'string') return v.replace(/\{\{([^}]+)\}\}/g, (m, k: string) => vars[k] ?? m);
  if (Array.isArray(v)) return v.map((x) => fill(x, vars));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, vars)]));
  return v;
}

/** Learns ids from a tool result: list_services → service:<name>, find_times → slot<i>/slotStaff<i>, find_my_bookings → booking<i>. */
function learn(tool: ToolName, result: unknown, vars: Record<string, string>) {
  const text = typeof result === 'string' ? result : '';
  const nl = text.indexOf('\n');
  if (nl < 0) return;
  let data: unknown;
  try { data = JSON.parse(text.slice(nl + 1)); } catch { return; }
  if (!Array.isArray(data)) return;
  data.forEach((d: Record<string, string>, i) => {
    if (tool === 'list_services') vars[`service:${d.name}`] = d.serviceId;
    if (tool === 'find_times') { vars[`slot${i}`] = d.startsAt; vars[`slotStaff${i}`] = d.staffId; }
    if (tool === 'find_my_bookings') vars[`booking${i}`] = d.bookingId;
  });
}

export async function playScenario(s: Scenario, send: Send, ctx: PlayContext): Promise<Played> {
  const vars: Record<string, string> = {};
  for (let i = 1; i <= 5; i++) vars[`workday${i}`] = workday(ctx.startedAt, i);
  const secret = s.secret ?? ctx.secret;
  const common = {
    call: { id: ctx.providerCallId, startedAt: ctx.startedAt.toISOString() },
    phoneNumber: { number: s.to ?? ctx.to },
    ...(s.from ? { customer: { number: s.from } } : {}),
  };
  const played: Played = [];
  const post = async (message: object) => {
    const res = await send({ message: { ...common, ...message } }, secret);
    const body = await res.json().catch(() => null);
    played.push({ status: res.status, body });
    return body as { results?: { result?: string }[] } | null;
  };
  if (!s.outbound) await post({ type: 'assistant-request' });
  const messages: { role: string; message: string }[] = [];
  let n = 0;
  for (const t of s.turns) {
    if ('caller' in t) messages.push({ role: 'user', message: t.caller });
    else if ('agent' in t) messages.push({ role: 'bot', message: t.agent });
    else if ('hook' in t) await ctx.onHook?.(t.hook);
    else {
      const args = typeof t.args === 'string' ? t.args : JSON.stringify(fill(t.args, vars));
      const body = await post({ type: 'tool-calls', toolCallList: [{ id: `tc-${++n}`, type: 'function', function: { name: t.tool, arguments: args } }] });
      learn(t.tool, body?.results?.[0]?.result, vars);
    }
  }
  await post({
    type: 'end-of-call-report', endedReason: s.endedReason, endedAt: new Date(ctx.startedAt.getTime() + 120_000).toISOString(),
    artifact: { messages, recordingUrl: null },
  });
  return played;
}
