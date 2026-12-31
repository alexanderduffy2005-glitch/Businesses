import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { approvedContacts } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { fakeStore } from '@/test/store';
import { checkConnections, connections, sendTest, type Pings } from './connections';
import { testSenders } from './notify/senders';
import type { Content } from './notify/types';

let db: Db;
beforeEach(async () => { db = await createTestDb(); });
const KEY = 'sk-very-secret-key';
const LIVE = {
  DATABASE_URL: 'postgres://u:p@db.example.com/x', MESSAGING_MODE: 'live', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: KEY, RECORDINGS_BUCKET: 'r',
  VAPI_API_KEY: KEY, VAPI_WEBHOOK_SECRET: KEY, DEFAULT_VOICE_ID: 'v', PUBLIC_BASE_URL: 'https://app.test', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_API_KEY: 'SK1', TWILIO_API_SECRET: KEY, TWILIO_VOICE_API_KEY: 'SK2', TWILIO_VOICE_API_SECRET: KEY,
  EMAIL_FROM: 'hello@example.com', SES_CONFIGURATION_SET: 'c', SES_ACCESS_KEY_ID: 'AK', SES_SECRET_ACCESS_KEY: KEY, ANTHROPIC_API_KEY: KEY,
};
const fine: Pings = { Calls: async () => {}, Texts: async () => {}, Emails: async () => {}, 'Job sheets': async () => {} };
const check = (env: Record<string, string>, pings: Pings = fine, store = () => fakeStore()) => checkConnections({ env, db, store, pings });
const one = async (name: string, ...a: Parameters<typeof check>) => (await check(...a)).find((c) => c.name === name);

describe('checking the connections', () => {
  it('all well', async () => {
    expect((await check(LIVE)).map((c) => [c.name, c.ok])).toEqual([
      ['Database', true], ['Recordings', true], ['Calls', true], ['Job sheets', true], ['Texts', true], ['Emails', true], ['Payments', true]]);
  });
  it('one broken connection does not hide the others, and never shows a key', async () => {
    const all = await check(LIVE, { ...fine, Texts: async () => { throw new Error(`the text service refused ${KEY}`); } }, () => fakeStore({ put: async () => { throw new Error('storage is down'); } }));
    expect(all.filter((c) => !c.ok).map((c) => [c.name, c.detail])).toEqual([['Recordings', 'storage is down'], ['Texts', 'the text service refused [hidden]']]);
    expect(JSON.stringify(all)).not.toContain(KEY);
  });
  it('one that never answers is given up on', async () => {
    const r = await checkConnections({ env: LIVE, db, store: () => fakeStore(), pings: { ...fine, Emails: () => new Promise(() => {}) }, waitMs: 1000 });
    expect(r.find((c) => c.name === 'Emails')).toMatchObject({ ok: false, detail: 'It did not answer in time' });
    expect(r.filter((c) => !c.ok)).toHaveLength(1);
  });
  it('says plainly when a setting is missing or misspelt', async () => {
    expect(await one('Texts', { ...LIVE, MESSAGING_MODE: 'Live' })).toEqual({ name: 'Texts', ok: false, detail: 'MESSAGING_MODE must be test or live' });
    expect(await one('Calls', { ...LIVE, DEFAULT_VOICE_ID: '' })).toEqual({ name: 'Calls', ok: false, detail: 'DEFAULT_VOICE_ID is not set' });
    expect(await one('Payments', { ...LIVE, PAYMENTS_MODE: 'live' })).toMatchObject({ ok: false });
  });
  it('leaves nothing behind in the recording store', async () => {
    const files = new Map<string, Uint8Array>();
    await check(LIVE, fine, () => fakeStore({}, files));
    expect(files.size).toBe(0);
  });
  it('asks nobody when messages are pretend', async () => {
    const pings = Object.fromEntries(Object.keys(fine).map((k) => [k, async () => { throw new Error('asked'); }])) as unknown as Pings;
    expect((await check({ DATABASE_URL: 'pglite:.data/x' }, pings)).every((c) => c.ok)).toBe(true);
  });
});

it('says which parts are real', () => {
  const state = (env: Record<string, string>) => Object.fromEntries(connections(env).map((c) => [c.name, c.state]));
  expect(state(LIVE)).toEqual({ Database: 'Real', Recordings: 'Real', Calls: 'Real', 'Job sheets': 'Real', Texts: 'Real', Emails: 'Real', Payments: 'Pretend' });
  expect(state({ DATABASE_URL: 'pglite:.data/x' })).toEqual({ Database: 'Pretend', Recordings: 'Pretend', Calls: 'Pretend', 'Job sheets': 'Pretend', Texts: 'Pretend', Emails: 'Pretend', Payments: 'Pretend' });
  expect(state({ ...LIVE, MESSAGING_MODE: 'yes' })).toMatchObject({ Texts: 'Set up wrongly', Emails: 'Set up wrongly', Database: 'Real' });
});

describe('a test message', () => {
  it('goes only to someone on the approved list, and says how each went', async () => {
    const [a] = await db.insert(approvedContacts).values({ name: 'Alex', mobile: '+447700900123', email: 'alex@example.com' }).returning();
    const sent: Content[] = [];
    const ok = { name: 'x', send: async (c: Content) => { sent.push(c); return { ok: true as const, id: '1' }; } };
    const senders = { ...testSenders(), sms: ok, email: { name: 'y', send: async () => ({ ok: false as const, retry: false, error: 'refused' }) } };
    expect(await sendTest(db, senders, a.id, new Date())).toBe('Text: sent. Email: not sent (refused).');
    expect(sent.map((c) => c.to)).toEqual(['+447700900123']);
    await expect(sendTest(db, senders, crypto.randomUUID(), new Date())).rejects.toThrow('Not found');
    await expect(sendTest(db, senders, 'x', new Date())).rejects.toThrow('Not found');
  });
  it('to someone with no email, sends only a text; a landline gets none', async () => {
    const [a, b] = await db.insert(approvedContacts).values([{ name: 'A', mobile: '+447700900123' }, { name: 'B', mobile: '+442079460000', email: 'b@example.com' }]).returning();
    expect(await sendTest(db, testSenders(), a.id, new Date())).toBe('Text: pretend, nothing was sent.');
    expect(await sendTest(db, testSenders(), b.id, new Date())).toBe('Email: pretend, nothing was sent.');
  });
});
