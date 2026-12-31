/** Which parts of the app are real, whether each one answers, and a test message to someone who has agreed to it. */
import { randomUUID } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { approvedContacts } from '@/db/schema';
import { vapiApi } from '@/voice/vapi-api';
import { mode, need, type Env } from './env';
import { NotFoundError } from './errors';
import { emailBody } from './notify/format';
import { sesApi } from './notify/ses';
import { twilioApi } from './notify/twilio';
import type { Content, MessageSender, Senders } from './notify/types';
import { isUkMobile } from './phone';
import { scrub } from './log';
import type { RecordingStore } from './voice/recordings';

type Ping = (env: Env) => Promise<void>;
export type Pings = Record<'Calls' | 'Job sheets' | 'Texts' | 'Emails', Ping>;
type Name = 'Database' | 'Recordings' | 'Payments' | keyof Pings;
export type Connection = { name: Name; state: 'Real' | 'Pretend' | 'Set up wrongly'; detail: string };

const PRETEND_MESSAGES = 'Messages are written and kept, but not sent';
const live = (env: Env) => mode(env, 'MESSAGING_MODE') === 'live';

/** For each part: why it is only pretend, or null once it is real. Throws if a setting is missing or wrong. */
const SET_UP: [Name, (env: Env) => string | null][] = [
  ['Database', (env) => (need(env, 'DATABASE_URL').startsWith('pglite:') ? 'The built-in database on this computer' : null)],
  ['Recordings', (env) => {
    if (!env.SUPABASE_URL && !env.VERCEL) return 'A folder on this computer';
    for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'RECORDINGS_BUCKET']) need(env, k);
    return null;
  }],
  ['Calls', (env) => {
    if (!live(env)) return 'Nobody is rung back';
    vapiApi(env);
    for (const k of ['VAPI_WEBHOOK_SECRET', 'DEFAULT_VOICE_ID']) need(env, k);
    return null;
  }],
  ['Job sheets', (env) => (env.ANTHROPIC_API_KEY ? null : 'A plain list of what was booked, with no summary')],
  ['Texts', (env) => { if (!live(env)) return PRETEND_MESSAGES; twilioApi(env); return null; }],
  ['Emails', (env) => { if (!live(env)) return PRETEND_MESSAGES; sesApi(env); return null; }],
  ['Payments', (env) => { if (mode(env, 'PAYMENTS_MODE') === 'live') throw new Error('Live payments are not available yet'); return 'Nobody is charged'; }],
];

/** What went wrong, with anything secret taken out. */
function why(e: unknown, env: Env): string {
  let text = scrub(e instanceof Error ? e.message : 'It did not work');
  for (const [k, v] of Object.entries(env)) if (v && v.length >= 8 && /KEY|SECRET|TOKEN|PASSWORD|DATABASE/.test(k)) text = text.replaceAll(v, '[hidden]');
  return text.slice(0, 200) || 'It did not work';
}

export function connections(env: Env): Connection[] {
  return SET_UP.map(([name, setUp]) => {
    try {
      const pretend = setUp(env);
      return pretend ? { name, state: 'Pretend', detail: pretend } : { name, state: 'Real', detail: '' };
    } catch (e) { return { name, state: 'Set up wrongly', detail: why(e, env) }; }
  });
}

const PINGS: Pings = {
  Calls: (env) => vapiApi(env).ping(),
  'Job sheets': async (env) => { await new Anthropic({ apiKey: need(env, 'ANTHROPIC_API_KEY'), timeout: 10_000, maxRetries: 0 }).models.list({ limit: 1 }); },
  Texts: (env) => twilioApi(env).ping(),
  Emails: (env) => sesApi(env).ping(),
};

/** Saves, reads and deletes a tiny file. */
async function tryStore(store: RecordingStore): Promise<void> {
  const key = `check-${randomUUID()}.json`;
  await store.put(key, new TextEncoder().encode('{}'));
  const back = await store.get(key);
  await store.delete(key);
  if (!back) throw new Error('A file was saved but could not be read back');
}

/** Asks each service whether our keys work. All at once, so one that is slow or broken does not hide the rest. */
export async function checkConnections(d: { env: Env; db: Db; store: () => RecordingStore; pings?: Pings; waitMs?: number }): Promise<{ name: string; ok: boolean; detail: string }[]> {
  const pings: Pings = d.pings ?? PINGS;
  return Promise.all(connections(d.env).map(async ({ name, state, detail }) => {
    if (state === 'Set up wrongly') return { name, ok: false, detail };
    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('It did not answer in time')), d.waitMs ?? 15_000); });
    const ask = async () => {
      if (name === 'Database') await d.db.execute(sql`select 1`);
      else if (name === 'Recordings') await tryStore(d.store());
      else if (state === 'Real' && name !== 'Payments') await pings[name](d.env);
    };
    try {
      await Promise.race([ask(), slow]);
      return { name, ok: true, detail: state === 'Pretend' ? `Pretend: ${detail}` : 'Working' };
    } catch (e) { return { name, ok: false, detail: why(e, d.env) }; } finally { clearTimeout(timer); }
  }));
}

/** Sends a test text and email to one person on the approved list, and says how each went. */
export async function sendTest(db: Db, senders: Senders, approvedId: string, now: Date): Promise<string> {
  const [a] = /^[0-9a-f-]{36}$/i.test(approvedId) ? await db.select().from(approvedContacts).where(eq(approvedContacts.id, approvedId)) : [];
  if (!a) throw new NotFoundError();
  const subject = 'A test from your AI receptionist';
  const text = `${subject}. If you can read this, it works.`;
  const content = { fromName: 'AI receptionist', sender: null, replyTo: null };
  const send = async (how: string, sender: MessageSender, c: Content) => {
    try {
      const r = await sender.send(c, `check-${how}-${a.id}-${now.getTime()}`);
      if (!r.ok) return `${how}: not sent (${r.error}).`;
      return sender.name === 'test' ? `${how}: pretend, nothing was sent.` : `${how}: sent.`;
    } catch (e) {
      console.error('a test message failed', e);
      return `${how}: it isn't known whether it was sent.`;
    }
  };
  const said: string[] = [];
  if (a.mobile && isUkMobile(a.mobile)) said.push(await send('Text', senders.sms, { ...content, to: a.mobile, subject: null, text, html: null }));
  if (a.email) said.push(await send('Email', senders.email, { ...content, to: a.email, subject, ...emailBody(subject, [{ text: 'If you can read this, it works.' }]) }));
  return said.join(' ') || 'They have no mobile number or email address.';
}
