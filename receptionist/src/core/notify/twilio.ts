/** Real texts, through Twilio's Irish service. Its keys work in one region only, and call records are kept in another. */
import { mode, need, type Env } from '../env';
import type { MessageSender } from './types';

const TIMEOUT_MS = 10_000;

function address(env: Env, name: string, fallback: string): string {
  const v = env[name] || fallback;
  const u = URL.canParse(v) ? new URL(v) : null;
  if (!u || u.protocol !== 'https:' || !(u.hostname === 'api.twilio.com' || u.hostname.endsWith('.twilio.com'))) throw new Error(`${name} is not a Twilio address`);
  return u.origin;
}

export type TextApi = MessageSender & { deleteMessage(sid: string): Promise<void>; deleteCall(sid: string): Promise<void>; ping(): Promise<void> };

export function twilioApi(env: Env, fetchFn: typeof fetch = fetch): TextApi {
  mode(env, 'MESSAGING_MODE');
  const account = need(env, 'TWILIO_ACCOUNT_SID');
  const at = (base: string, key: string, secret: string) => (path: string, init: RequestInit = {}) => fetchFn(`${base}/2010-04-01/Accounts/${encodeURIComponent(account)}${path}`, {
    ...init, headers: { authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}` }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error',
  });
  const texts = at(address(env, 'TWILIO_API_BASE', 'https://api.dublin.ie1.twilio.com'), need(env, 'TWILIO_API_KEY'), need(env, 'TWILIO_API_SECRET'));
  const voice = at(address(env, 'TWILIO_VOICE_API_BASE', 'https://api.twilio.com'), need(env, 'TWILIO_VOICE_API_KEY'), need(env, 'TWILIO_VOICE_API_SECRET'));
  const reportTo = `${need(env, 'PUBLIC_BASE_URL').replace(/\/+$/, '')}/api/messages/twilio`;

  const remove = async (ask: typeof texts, path: string) => {
    const res = await ask(path, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new Error(`the text service would not delete a record: ${res.status}`);
  };

  return {
    name: 'twilio',
    async send(c) {
      const res = await texts('/Messages.json', { method: 'POST', body: new URLSearchParams({ To: c.to, From: c.sender ?? 'Reception', Body: c.text, StatusCallback: reportTo }) });
      if (res.status >= 400 && res.status < 500 && res.status !== 408) {
        const { code } = await res.json().catch(() => ({})) as { code?: number };
        // Its own wording repeats the number, so only the code is kept. A key or limit problem is ours to fix, so it is worth another go.
        return { ok: false, retry: [401, 403, 429].includes(res.status), error: `The text service refused this (${[res.status, code].filter(Boolean).join(', ')})` };
      }
      if (!res.ok) throw new Error(`the text service answered ${res.status}`);
      const { sid } = await res.json() as { sid?: string };
      if (!sid) throw new Error('the text service gave no reference');
      return { ok: true, id: sid };
    },
    deleteMessage: (sid) => remove(texts, `/Messages/${encodeURIComponent(sid)}.json`),
    deleteCall: (sid) => remove(voice, `/Calls/${encodeURIComponent(sid)}.json`),
    async ping() {
      for (const [ask, path] of [[texts, '/Messages.json?PageSize=1'], [voice, '/Calls.json?PageSize=1']] as const) {
        const res = await ask(path);
        if (!res.ok) throw new Error(`the text service answered ${res.status}`);
      }
    },
  };
}
