/** Recordings in Supabase Storage, in a private bucket. */
import { StorageClient } from '@supabase/storage-js';
import { checkKey, type RecordingStore } from './recordings';

const TIMEOUT_MS = 60_000;
const PAGE = 1000;

type StorageError = { message: string; status?: number; statusCode?: string | number };
const missing = (e: StorageError) => e.status === 404 || String(e.statusCode) === '404' || e.message === 'Object not found';

export class CloudRecordingStore implements RecordingStore {
  private files;
  constructor(o: { url: string; key: string; bucket: string; fetchFn?: typeof fetch }) {
    const go = o.fetchFn ?? fetch;
    const timed = ((u: RequestInfo | URL, init?: RequestInit) => go(u, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })) as typeof fetch;
    this.files = new StorageClient(`${o.url.replace(/\/+$/, '')}/storage/v1`, { apikey: o.key, authorization: `Bearer ${o.key}` }, timed).from(o.bucket);
  }

  private fail(what: string, e: StorageError): never {
    throw new Error(`Recording storage could not ${what}: ${e.message}`);
  }

  async put(key: string, data: Uint8Array) {
    checkKey(key);
    const { error } = await this.files.upload(key, data as unknown as ArrayBufferView & BodyInit as never, { contentType: key.endsWith('.json') ? 'application/json' : 'audio/mpeg', upsert: true });
    if (error) this.fail('save', error);
  }

  async get(key: string) {
    checkKey(key);
    const { data, error } = await this.files.download(key);
    if (error) return missing(error) ? null : this.fail('read', error);
    return new Uint8Array(await data.arrayBuffer());
  }

  async delete(key: string) {
    checkKey(key);
    const { error } = await this.files.remove([key]);
    if (error) this.fail('delete', error);
  }

  async list(prefix: string) {
    const names: string[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await this.files.list('', { search: prefix, limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
      if (error) this.fail('list', error);
      names.push(...data.map((f) => f.name));
      if (data.length < PAGE) return names.filter((n) => n.startsWith(prefix)); // the search also finds it in the middle of a name
    }
  }

  async link(key: string, seconds: number) {
    checkKey(key);
    const { data, error } = await this.files.createSignedUrl(key, seconds);
    if (error) return missing(error) ? null : this.fail('make a link', error);
    return data.signedUrl;
  }
}
