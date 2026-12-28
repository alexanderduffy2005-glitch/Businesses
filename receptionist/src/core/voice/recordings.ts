/** Call recordings, copied from the phone service into our own storage after each call. */
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { and, asc, desc, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { calls } from '@/db/schema';
import { can, resolveBusinessId, type SessionUser } from '../access';
import { mode, type Env } from '../env';
import { NotFoundError } from '../errors';
import { each } from '../run';

export interface RecordingStore {
  put(key: string, data: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  /** Fine if there is nothing to delete. */
  delete(key: string): Promise<void>;
  /** The keys that start with this, in order. */
  list(prefix: string): Promise<string[]>;
  /** A web address that plays it for this many seconds; null if this store has none, or there is nothing there. */
  link(key: string, seconds: number): Promise<string | null>;
}

export const recordingKey = (callId: string) => `${callId}.mp3`;

const SAFE_KEY = /^[A-Za-z0-9_-]+\.(mp3|json)$/;
export function checkKey(key: string): void {
  if (!SAFE_KEY.test(key)) throw new Error('Bad recording key');
}

/** Stores recordings as files in one folder, for use on your own computer. */
export class LocalRecordingStore implements RecordingStore {
  constructor(private dir: string) {}
  async put(key: string, data: Uint8Array) {
    checkKey(key);
    await mkdir(this.dir, { recursive: true });
    await writeFile(path.join(this.dir, key), data);
  }
  async get(key: string) {
    if (!SAFE_KEY.test(key)) return null;
    try { return new Uint8Array(await readFile(path.join(this.dir, key))); } catch { return null; }
  }
  async delete(key: string) {
    checkKey(key);
    await rm(path.join(this.dir, key), { force: true });
  }
  async list(prefix: string) {
    return (await readdir(this.dir).catch(() => [])).filter((k) => k.startsWith(prefix)).sort();
  }
  async link(): Promise<string | null> { return null; }
}

export const recordingsDir = () => process.env.RECORDINGS_DIR || '.data/recordings';

const MAX_BYTES = 50 * 1024 * 1024;

/** Only the phone service's own addresses: a forged one could make our server fetch something private. */
export function allowedRecording(url: string, env: Env = process.env): boolean {
  if (!env.RECORDING_HOSTS && mode(env, 'MESSAGING_MODE') === 'test') return true;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  const hosts = (env.RECORDING_HOSTS || '.vapi.ai').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return u.protocol === 'https:' && hosts.some((h) => (h.startsWith('.') ? u.hostname.endsWith(h) : u.hostname === h));
}

/** Reads the whole answer, giving up as soon as it is too long to be a recording. */
async function readUpTo(res: Response, max: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for (const reader = res.body!.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel(); throw new Error('the recording is too big'); }
    parts.push(value);
  }
  return new Uint8Array(Buffer.concat(parts));
}

const DOWNLOAD_MS = 20_000, BUDGET_MS = 30_000;
export const KEEP_TRYING_MS = 3 * 24 * 3600_000;

/** Downloads a call's recording and stores it. Returns false (and changes nothing) if the download fails. */
export async function copyRecording(db: Db, callId: string, url: string, store: RecordingStore, fetchFn: typeof fetch = fetch, timeoutMs = DOWNLOAD_MS): Promise<boolean> {
  try {
    if (!allowedRecording(url)) throw new Error('not an address recordings come from');
    const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
    if (!res.ok) throw new Error(`download returned ${res.status}`);
    const key = recordingKey(callId);
    await store.put(key, await readUpTo(res, MAX_BYTES));
    const kept = await db.update(calls).set({ recordingPath: key }).where(and(eq(calls.id, callId), isNull(calls.erasedAt))).returning({ id: calls.id });
    if (!kept.length) await store.delete(key); // the caller was deleted while it downloaded
    return kept.length > 0;
  } catch (e) {
    console.error(`recording for call ${callId} not copied`, e);
    await db.update(calls).set({ recordingAttempts: sql`${calls.recordingAttempts} + 1` }).where(eq(calls.id, callId));
    return false;
  }
}

/** Copies recordings that were missed (the server restarted, or Vapi's link failed once), for up to three days after the call.
 *  Stops starting new ones once its time is up. Returns how many were copied. */
export async function retryMissingRecordings(db: Db, store: RecordingStore, fetchFn: typeof fetch = fetch,
  { now = new Date(), timeoutMs = DOWNLOAD_MS, budgetMs = BUDGET_MS } = {}): Promise<number> {
  const stopAt = Date.now() + budgetMs;
  const rows = await db.select({ id: calls.id, url: calls.recordingUrl }).from(calls)
    .where(and(isNotNull(calls.recordingUrl), isNull(calls.recordingPath), gt(calls.startedAt, new Date(now.getTime() - KEEP_TRYING_MS))))
    .orderBy(asc(calls.recordingAttempts), desc(calls.startedAt));
  let n = 0;
  await each('recording', rows, async (r) => {
    if (Date.now() < stopAt && r.url && await copyRecording(db, r.id, r.url, store, fetchFn, timeoutMs)) n++;
  });
  return n;
}

/** Where the recording is, if this user may hear this call; otherwise null. */
export async function recordingFor(db: Db, user: SessionUser, callId: string): Promise<{ key: string; businessId: string } | null> {
  if (!can(user, 'viewCalls') || !/^[0-9a-f-]{36}$/i.test(callId)) return null;
  const [c] = await db.select({ businessId: calls.businessId, recordingPath: calls.recordingPath }).from(calls).where(eq(calls.id, callId));
  if (!c?.recordingPath) return null;
  try { resolveBusinessId(user, c.businessId); } catch (e) { if (e instanceof NotFoundError) return null; throw e; }
  return { key: c.recordingPath, businessId: c.businessId };
}
