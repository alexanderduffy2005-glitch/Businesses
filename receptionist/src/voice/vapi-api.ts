/** Asking Vapi to do things: ring someone, or delete its copy of a call. */
import { mode, need, type Env } from '@/core/env';
import type { DialRequest, Dialler } from '@/core/notify/types';

const TIMEOUT_MS = 10_000;

/** In live mode only the European service will do: it is where callers have been told their data is kept. */
function baseUrl(env: Env): string {
  const base = env.VAPI_API_BASE || 'https://api.eu.vapi.ai';
  if (!URL.canParse(base)) throw new Error('VAPI_API_BASE is not a web address');
  const { protocol, hostname, origin } = new URL(base);
  if (mode(env, 'MESSAGING_MODE') === 'live' && !(protocol === 'https:' && hostname.endsWith('.eu.vapi.ai'))) throw new Error('VAPI_API_BASE must be the European service');
  return origin;
}

export function vapiApi(env: Env, fetchFn: typeof fetch = fetch) {
  const base = baseUrl(env), key = need(env, 'VAPI_API_KEY');
  const ask = (path: string, init: RequestInit = {}) => fetchFn(`${base}${path}`, {
    ...init, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error',
  });

  return {
    /** Throws when it is not known whether it rang. */
    async dial(r: DialRequest): ReturnType<Dialler['dial']> {
      let lines: { id: string; number?: string }[];
      try {
        const res = await ask('/phone-number?limit=1000');
        if (!res.ok) throw new Error(`answered ${res.status}`);
        lines = await res.json() as typeof lines;
      } catch (e) {
        console.error('ringing: could not look up our lines', e);
        return { ok: false, error: 'The phone service could not be reached' }; // nothing has rung yet
      }
      const line = lines.find((l) => l.number === r.from);
      if (!line) return { ok: false, error: 'This number is not set up at the phone service' };
      const res = await ask('/call', { method: 'POST', body: JSON.stringify({ phoneNumberId: line.id, customer: { number: r.to }, assistant: r.assistant }) });
      if (res.status >= 400 && res.status < 500 && res.status !== 408) return { ok: false, error: `The phone service refused this call (${res.status})` };
      if (!res.ok) throw new Error(`the phone service answered ${res.status}`);
      const { id } = await res.json() as { id?: string };
      return { ok: true, providerCallId: id ?? null };
    },
    /** Deletes Vapi's copy of a call. Fine if it has already gone. */
    async deleteCall(id: string): Promise<void> {
      const res = await ask(`/call/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw new Error(`the phone service would not delete a call: ${res.status}`);
    },
    /** Throws unless the key works. */
    async ping(): Promise<void> {
      const res = await ask('/phone-number?limit=1');
      if (!res.ok) throw new Error(`the phone service answered ${res.status}`);
    },
  };
}
