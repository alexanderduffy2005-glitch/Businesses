import { describe, expect, it } from 'vitest';
import { twilioApi } from './twilio';
import type { Content } from './types';

const env = {
  MESSAGING_MODE: 'live', PUBLIC_BASE_URL: 'https://app.test/', TWILIO_ACCOUNT_SID: 'AC1',
  TWILIO_API_KEY: 'SK1', TWILIO_API_SECRET: 's1', TWILIO_VOICE_API_KEY: 'SK2', TWILIO_VOICE_API_SECRET: 's2',
};
const text: Content = { to: '+447700900123', fromName: 'Salon One', sender: 'SalonOne', replyTo: null, subject: null, text: "you're booked", html: null };
const basic = (k: string) => `Basic ${Buffer.from(k).toString('base64')}`;

function twilio(answer: () => Response | Promise<Response>) {
  const seen: { url: string; init: RequestInit }[] = [];
  return { seen, api: twilioApi(env, (async (url: string, init: RequestInit) => { seen.push({ url, init }); return answer(); }) as unknown as typeof fetch) };
}

describe('real texts', () => {
  it('go from the business, with somewhere to report back to', async () => {
    const { api, seen } = twilio(() => Response.json({ sid: 'SM1' }, { status: 201 }));
    expect(await api.send(text, 'k')).toEqual({ ok: true, id: 'SM1' });
    expect(seen[0].url).toBe('https://api.dublin.ie1.twilio.com/2010-04-01/Accounts/AC1/Messages.json');
    expect(new Headers(seen[0].init.headers).get('authorization')).toBe(basic('SK1:s1'));
    expect(Object.fromEntries(new URLSearchParams(String(seen[0].init.body)))).toEqual({ To: '+447700900123', From: 'SalonOne', Body: "you're booked", StatusCallback: 'https://app.test/api/messages/twilio' });
  });
  it.each([[400, false], [429, true], [401, true]])('a %i is certain; again? %s', async (status, retry) => {
    const r = await twilio(() => Response.json({ code: 21211, message: 'Invalid number +447700900123' }, { status })).api.send(text, 'k');
    expect(r).toEqual({ ok: false, retry, error: `The text service refused this (${status}, 21211)` });
  });
  it.each([
    ['timeout', () => { throw new DOMException('timed out', 'TimeoutError'); }],
    ['500', () => new Response('', { status: 500 })],
    ['a reply that is not JSON', () => new Response('<html>', { status: 201 })],
    ['a reply with no id', () => Response.json({}, { status: 201 })],
  ])('%s: not known, so it throws', (_, answer) => expect(twilio(answer).api.send(text, 'k')).rejects.toThrow());
});

describe('deleting their copies', () => {
  it('texts and call records, each at its own address with its own key', async () => {
    const { api, seen } = twilio(() => new Response(null, { status: 204 }));
    await api.deleteMessage('SM1');
    await api.deleteCall('CA1');
    expect(seen.map((s) => [s.init.method, s.url, new Headers(s.init.headers).get('authorization')])).toEqual([
      ['DELETE', 'https://api.dublin.ie1.twilio.com/2010-04-01/Accounts/AC1/Messages/SM1.json', basic('SK1:s1')],
      ['DELETE', 'https://api.twilio.com/2010-04-01/Accounts/AC1/Calls/CA1.json', basic('SK2:s2')],
    ]);
  });
  it('one already gone is fine; anything else fails, to be tried again', async () => {
    await expect(twilio(() => new Response('', { status: 404 })).api.deleteMessage('x')).resolves.toBeUndefined();
    await expect(twilio(() => new Response('', { status: 409 })).api.deleteCall('x')).rejects.toThrow('409');
  });
});

it('checks both keys', async () => {
  const { api, seen } = twilio(() => Response.json({}));
  await api.ping();
  expect(seen.map((s) => new URL(s.url).host)).toEqual(['api.dublin.ie1.twilio.com', 'api.twilio.com']);
  await expect(twilio(() => new Response('', { status: 401 })).api.ping()).rejects.toThrow('401');
});

it('will not send its key anywhere else', () => {
  for (const TWILIO_API_BASE of ['http://api.twilio.com', 'https://twilio.com.evil.com', 'x']) expect(() => twilioApi({ ...env, TWILIO_API_BASE })).toThrow('TWILIO_API_BASE');
});
