/** The nightly clean-up: removes what has been kept long enough. Everything is counted in UK days. */
import { TZDate } from '@date-fns/tz';
import { and, eq, exists, isNotNull, isNull, lt, ne, notInArray, or, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { accessLog, bookings, businesses, calls, clients, jobRuns, messages } from '@/db/schema';
import { TIMEZONE } from '../availability';
import { addMonths } from '../billing/dates';
import { DELETED } from '../clients';
import { each } from '../run';
import { addDays, localDate, localDateTime } from '../time';
import { recordingKey, type RecordingStore } from '../voice/recordings';
import { removeClosed } from './closing';
import { clearOldDeletions } from './deletion-list';
import { eraseCalls, removeClient } from './erase';

const MESSAGE_DAYS = 90, CALLER_MONTHS = 12, LOG_MONTHS = 12;
const START_HOUR = 3;

export type CleanedUp = { recordings: number; callers: number; clients: number; messages: number; log: number; businesses: number };

/** Anything from before this moment has been kept for more than n days: it is still there on day n, and gone on day n + 1. */
const daysBefore = (now: Date, n: number) => localDateTime(addDays(localDate(now), -n));
const monthsBefore = (now: Date, n: number) => localDateTime(addMonths(localDate(now), -n));

async function oldRecordings(db: Db, store: RecordingStore, now: Date): Promise<number> {
  let n = 0;
  await each('recordings of business', await db.select({ id: businesses.id, days: businesses.recordingDays }).from(businesses), async (b) => {
    const rows = await db.select({ id: calls.id }).from(calls).where(and(
      eq(calls.businessId, b.id), lt(calls.startedAt, daysBefore(now, b.days)), or(isNotNull(calls.recordingPath), isNotNull(calls.recordingUrl)),
    ));
    await each('recording of call', rows, async ({ id }) => {
      await store.delete(recordingKey(id));
      await db.update(calls).set({ recordingPath: null, recordingUrl: null }).where(eq(calls.id, id));
      n++;
    });
  });
  return n;
}

/** Someone who has booked, at any time. Leaving a message gives a caller a client record too, but does not make them one of these. */
const hasBooked = (db: Db) => exists(db.select({ id: bookings.id }).from(bookings).where(eq(bookings.clientId, clients.id)));

/** Calls from long ago by people who never booked, and any deletion that stopped part way. */
async function oldCallers(db: Db, store: RecordingStore, now: Date): Promise<number> {
  const isClient = exists(db.select({ id: clients.id }).from(clients).where(and(
    eq(clients.businessId, calls.businessId), or(eq(clients.id, calls.clientId), eq(clients.phone, calls.fromNumber)), hasBooked(db),
  )));
  const rows = await db.select({ id: calls.id, businessId: calls.businessId }).from(calls).where(and(ne(calls.fromNumber, DELETED), or(
    isNotNull(calls.erasedAt),
    and(lt(calls.startedAt, monthsBefore(now, CALLER_MONTHS)), sql`not ${isClient}`),
  )));
  let n = 0;
  await each('details of call', rows, async (c) => { await eraseCalls(db, store, c.businessId, [c.id], now); n++; });
  return n;
}

/** What we know of people who never booked, once their last call has gone. */
async function neverBooked(db: Db, now: Date): Promise<number> {
  const due = and(ne(clients.phone, DELETED), lt(clients.createdAt, monthsBefore(now, CALLER_MONTHS)), sql`not ${hasBooked(db)}`, sql`not ${exists(
    db.select({ id: calls.id }).from(calls).where(and(eq(calls.businessId, clients.businessId), or(eq(calls.clientId, clients.id), and(isNull(calls.clientId), eq(calls.fromNumber, clients.phone))))),
  )}`);
  let n = 0;
  await each('client who never booked', await db.select({ id: clients.id }).from(clients).where(due), async ({ id }) => {
    await db.transaction(async (t) => {
      const tx = t as unknown as Db;
      // Held first, then looked at again: they may have rung or booked since.
      const [held] = await tx.select().from(clients).where(eq(clients.id, id)).for('update');
      const [still] = held ? await tx.select({ id: clients.id }).from(clients).where(and(eq(clients.id, id), due)) : [];
      if (!still) return;
      await removeClient(tx, held, now);
      n++;
    });
  });
  return n;
}

/** Clears what messages said and who they went to. That one was sent, and when, stays. */
async function oldMessages(db: Db, now: Date): Promise<number> {
  const rows = await db.update(messages).set({ to: null, subject: null, text: null, html: null, data: {} }).where(and(
    notInArray(messages.status, ['queued', 'sending']), lt(sql`coalesce(${messages.sentAt}, ${messages.dueAt})`, daysBefore(now, MESSAGE_DAYS).toISOString()),
    or(isNotNull(messages.to), isNotNull(messages.subject), isNotNull(messages.text), isNotNull(messages.html), sql`${messages.data} <> '{}'::jsonb`),
  )).returning({ id: messages.id });
  return rows.length;
}

const oldLog = async (db: Db, now: Date): Promise<number> =>
  (await db.delete(accessLog).where(lt(accessLog.createdAt, monthsBefore(now, LOG_MONTHS))).returning({ id: accessLog.id })).length;

/** Removes everything whose time is up. One thing that cannot be removed is logged, and tried again the next night. */
export async function runCleanUp(db: Db, store: RecordingStore, now: Date): Promise<CleanedUp> {
  const done: CleanedUp = { recordings: 0, callers: 0, clients: 0, messages: 0, log: 0, businesses: 0 };
  const parts: { id: keyof CleanedUp; run: () => Promise<number> }[] = [
    { id: 'recordings', run: () => oldRecordings(db, store, now) },
    { id: 'callers', run: () => oldCallers(db, store, now) },
    { id: 'clients', run: () => neverBooked(db, now) }, // after their calls
    { id: 'messages', run: () => oldMessages(db, now) },
    { id: 'log', run: () => oldLog(db, now) },
    { id: 'businesses', run: () => removeClosed(db, store, now) },
  ];
  await each('clean-up of', parts, async (p) => { done[p.id] = await p.run(); });
  await each('clean-up of', [{ id: 'the deletion list' }], () => clearOldDeletions(store, now));
  return done;
}

/** Runs the clean-up once each night, from 3am. Of two runs at once, only one does it. Returns how many things were removed. */
export async function cleanUpIfDue(db: Db, store: RecordingStore, now: Date): Promise<number> {
  if (new TZDate(now.getTime(), TIMEZONE).getHours() < START_HOUR) return 0;
  const today = localDate(now);
  const [mine] = await db.insert(jobRuns).values({ name: 'clean-up', lastRunOn: today })
    .onConflictDoUpdate({ target: jobRuns.name, set: { lastRunOn: today }, setWhere: lt(jobRuns.lastRunOn, today) }).returning();
  if (!mine) return 0;
  return Object.values(await runCleanUp(db, store, now)).reduce((a, b) => a + b, 0);
}
