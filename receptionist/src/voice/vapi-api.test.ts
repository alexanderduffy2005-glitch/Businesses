import { describe, expect, it, vi } from 'vitest';
import type { DialRequest } from '@/core/notify/types';
import { vapiApi } from './vapi-api';

const env = { VAPI_API_KEY: 'key-1', MESSAGING_MODE: 'live' };
const req = { callbackId: 'cb', to: '+447700900999', from: '+441632960001', assistant: { name: 'x' } } as unknown as DialRequest;
const numbers = [{ id: 'other', number: '+441632960002' }, { id: 'pn-1', number: '+441632960001' }];

/** The phone service: `call` says how it answers a request to ring or delete. */
function service(call: () => Response | Promise<Response>, list: () => Response = () => Response.json(numbers)) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => { seen.push({ url, init }); return url.includes('/phone-number') ? list() : call(); }) as unknown as typeof fetch;
  return { api: vapiApi(env, fetchFn), seen };
}

describe('ringing someone', () => {
  it('uses the line they rang and gives back the call id', async () => {
    const { api, seen } = service(() => Response.json({ id: 'call-1' }, { status: 201 }));
    expect(await api.dial(req)).toEqual({ ok: true, providerCallId: 'call-1' });
    expect(seen[1].url).toBe('https://api.eu.vapi.ai/call');
    expect(new Headers(seen[1].init.headers).get('authorization')).toBe('Bearer key-1');
    expect(JSON.parse(String(seen[1].init.body))).toEqual({ phoneNumberId: 'pn-1', customer: { number: '+447700900999' }, assistant: { name: 'x' } });
  });
  it('refused is certain, and the reason keeps the number out', async () => {
    const r = await service(() => Response.json({ message: 'cannot ring +447700900999' }, { status: 400 })).api.dial(req);
    expect(r).toEqual({ ok: false, error: 'The phone service refused this call (400)' });
  });
  it('a 500 or no answer is not known', async () => {
    await expect(service(() => new Response('', { status: 500 })).api.dial(req)).rejects.toThrow('500');
    await expect(service(() => { throw new DOMException('timed out', 'TimeoutError'); }).api.dial(req)).rejects.toThrow('timed out');
  });
  it('nothing was rung if the line is not there, or could not be looked up', async () => {
    const call = vi.fn(() => Response.json({}));
    expect(await service(call, () => Response.json([])).api.dial(req)).toEqual({ ok: false, error: 'This number is not set up at the phone service' });
    expect(await service(call, () => new Response('', { status: 503 })).api.dial(req)).toEqual({ ok: false, error: 'The phone service could not be reached' });
    expect(call).not.toHaveBeenCalled();
  });
});

describe('deleting a call', () => {
  it('works, and one already gone is fine', async () => {
    const { api, seen } = service(() => Response.json({}));
    await api.deleteCall('call/1');
    expect(seen[0]).toMatchObject({ url: 'https://api.eu.vapi.ai/call/call%2F1', init: { method: 'DELETE' } });
    await expect(service(() => new Response('', { status: 404 })).api.deleteCall('x')).resolves.toBeUndefined();
  });
  it('fails loudly otherwise, so it is tried again', () => expect(service(() => new Response('', { status: 500 })).api.deleteCall('x')).rejects.toThrow('500'));
});

it('says whether the key works', async () => {
  await expect(service(() => Response.json({})).api.ping()).resolves.toBeUndefined();
  await expect(service(() => Response.json({}), () => new Response('', { status: 401 })).api.ping()).rejects.toThrow('401');
});

it('will not talk to an address outside Europe, or without a key', () => {
  for (const VAPI_API_BASE of ['https://api.vapi.ai', 'http://api.eu.vapi.ai', 'https://api.eu.vapi.ai.evil.com', 'nonsense']) {
    expect(() => vapiApi({ ...env, VAPI_API_BASE }), VAPI_API_BASE).toThrow('VAPI_API_BASE');
  }
  expect(() => vapiApi({ MESSAGING_MODE: 'live' })).toThrow('VAPI_API_KEY is not set');
});
