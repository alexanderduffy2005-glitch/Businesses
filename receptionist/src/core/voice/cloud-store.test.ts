import { describe, expect, it, vi } from 'vitest';
import { getStore } from '../stores';
import { CloudRecordingStore } from './cloud-store';
import { LocalRecordingStore } from './recordings';

/** Answers as Supabase Storage does. */
function supabase() {
  const files = new Map<string, Uint8Array>();
  const seen: { method: string; path: string; key: string | null }[] = [];
  let broken: number | null = null;
  const json = (v: unknown, status = 200) => Response.json(v, { status });
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input)), method = init.method ?? 'GET';
    const path = url.pathname.replace('/storage/v1/object/', '');
    seen.push({ method, path, key: new Headers(init.headers).get('apikey') });
    if (broken) return json({ statusCode: String(broken), error: 'x', message: 'down' }, broken);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    if (path === 'list/rec') {
      const all = [...files.keys()].sort().filter((k) => k.includes(body.search ?? ''));
      return json(all.slice(body.offset, body.offset + body.limit).map((name) => ({ name })));
    }
    if (path.startsWith('sign/')) return json({ signedURL: `/object/${path}?token=T&for=${body.expiresIn}` });
    if (method === 'DELETE') { for (const k of body.prefixes) files.delete(k); return json([]); }
    const name = path.replace('rec/', '');
    if (method === 'GET') return files.has(name) ? new Response(files.get(name) as BodyInit) : json({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 400);
    files.set(name, new Uint8Array(await new Response(init.body).arrayBuffer()));
    return json({ Key: path });
  }) as typeof fetch;
  return { files, seen, fetchFn, break: (s: number | null) => { broken = s; } };
}
const make = () => { const s = supabase(); return { s, store: new CloudRecordingStore({ url: 'https://p.supabase.co', key: 'service-key', bucket: 'rec', fetchFn: s.fetchFn }) }; };
const bytes = new Uint8Array([1, 2, 3]);

describe('recordings in the cloud', () => {
  it('stores, reads, links and deletes; deleting something already gone is fine', async () => {
    const { s, store } = make();
    await store.put('a.mp3', bytes);
    await store.put('a.mp3', bytes); // copied twice
    expect(await store.get('a.mp3')).toEqual(bytes);
    expect(await store.get('b.mp3')).toBeNull();
    expect(await store.link('a.mp3', 60)).toMatch(/^https:\/\/p\.supabase\.co\/storage\/v1\/object\/sign\/rec\/a\.mp3\?token=T&for=60/);
    await store.delete('a.mp3');
    await store.delete('a.mp3');
    expect(s.files.size).toBe(0);
    expect(s.seen.every((x) => x.key === 'service-key')).toBe(true);
  });

  it('lists everything with a prefix, however much there is', async () => {
    const { s, store } = make();
    for (let i = 0; i < 1500; i++) s.files.set(`deleted-${String(i).padStart(5, '0')}.json`, bytes);
    s.files.set('not-deleted-1.json', bytes);
    expect(await store.list('deleted-')).toHaveLength(1500);
  });

  it('fails loudly when the service does, so it is tried again', async () => {
    const { s, store } = make();
    s.break(500);
    for (const go of [() => store.put('a.mp3', bytes), () => store.get('a.mp3'), () => store.delete('a.mp3'), () => store.list('deleted-'), () => store.link('a.mp3', 60)]) {
      await expect(go()).rejects.toThrow('Recording storage');
    }
  });

  it('refuses keys that could point elsewhere', async () => {
    const { s, store } = make();
    for (const k of ['../x.mp3', 'a/b.mp3', 'a.exe', '']) await expect(store.put(k, bytes)).rejects.toThrow('Bad recording key');
    expect(s.seen).toEqual([]);
  });
});

describe('choosing a store', () => {
  it('is the cloud once it is set up, and a folder on your own computer', () => {
    expect(getStore({ SUPABASE_URL: 'https://p.supabase.co', SUPABASE_SERVICE_KEY: 'k', RECORDINGS_BUCKET: 'rec' })).toBeInstanceOf(CloudRecordingStore);
    expect(getStore({})).toBeInstanceOf(LocalRecordingStore);
  });
  it('says what is missing, and never keeps recordings on the host, which forgets them', () => {
    expect(() => getStore({ SUPABASE_URL: 'https://p.supabase.co', RECORDINGS_BUCKET: 'rec' })).toThrow('SUPABASE_SERVICE_KEY is not set');
    expect(() => getStore({ VERCEL: '1' })).toThrow('SUPABASE_URL is not set');
  });
});
vi.setConfig({ testTimeout: 10_000 });
