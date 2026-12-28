/** A client's own data, or a whole business's, as a zip file. One recording is in memory at a time. */
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { Zip, ZipPassThrough, strToU8 } from 'fflate';
import type { Db } from '@/db/client';
import { bookings, businesses, callbacks, calls, clients, inboxItems, messages, services, staff, type CallRow } from '@/db/schema';
import { can, resolveBusinessId, type SessionUser } from '../access';
import { outcomeLabel } from '../calls';
import { DELETED } from '../clients';
import { ForbiddenError, NotFoundError } from '../errors';
import { escapeHtml } from '../notify/format';
import { messageLabel } from '../notify/view';
import { displayPhone } from '../phone';
import { formatTime, localDate } from '../time';
import type { RecordingStore } from '../voice/recordings';
import { logAccess } from './access-log';
import { callsOf } from './erase';

/** `data` gives null for a file that should be left out. */
export type ExportFile = { name: string; data: () => Promise<Uint8Array | null> };

const UUID = /^[0-9a-f-]{36}$/i;
const when = (d: Date) => `${localDate(d)} ${formatTime(d)}`;
const length = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** Each file is read only once the one before it has been taken. Stored as they are: recordings do not get smaller. */
export function zipStream(files: AsyncIterable<ExportFile>): ReadableStream<Uint8Array> {
  const it = files[Symbol.asyncIterator]();
  let zip: Zip;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      zip = new Zip((err, chunk, final) => {
        if (err) { controller.error(err); return; }
        if (chunk.length) controller.enqueue(chunk);
        if (final) controller.close();
      });
    },
    async pull() {
      for (;;) {
        const next = await it.next();
        if (next.done) { zip.end(); return; }
        const data = await next.value.data();
        if (!data) continue;
        const entry = new ZipPassThrough(next.value.name);
        zip.add(entry);
        entry.push(data, true);
        return;
      }
    },
    async cancel() { await it.return?.(); },
  }, { highWaterMark: 0 });
}

const textFile = (name: string, make: () => string): ExportFile => ({ name, data: async () => strToU8(make()) });
const json = (v: unknown) => JSON.stringify(v, null, 2);

/** The recordings of these calls, named by when they were, e.g. recordings/2027-01-04-1000.mp3. */
function* recordings(store: RecordingStore, rows: CallRow[]): Generator<ExportFile> {
  const used = new Map<string, number>();
  for (const c of rows) {
    if (!c.recordingPath) continue;
    const key = c.recordingPath, base = `${localDate(c.startedAt)}-${formatTime(c.startedAt).replace(':', '')}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    yield { name: `recordings/${base}${n > 1 ? `-${n}` : ''}.mp3`, data: () => store.get(key) };
  }
}

const bookingRows = (db: Db, businessId: string) => db.select({ b: bookings, client: clients.name, phone: clients.phone, service: services.name, staffName: staff.name })
  .from(bookings).innerJoin(clients, eq(clients.id, bookings.clientId)).innerJoin(services, eq(services.id, bookings.serviceId)).innerJoin(staff, eq(staff.id, bookings.staffId));

const bookingData = (r: Awaited<ReturnType<typeof bookingRows>>[number]) => ({
  when: when(r.b.startsAt), service: r.service, with: r.staffName, status: r.b.status, bookedOn: when(r.b.createdAt),
  notes: r.b.clientNotes, answers: r.b.callerAnswers, ownerNotes: r.b.ownerNotes,
});
const callData = (c: CallRow) => ({
  when: when(c.startedAt), direction: c.direction, minutes: length(c.durationSeconds), outcome: outcomeLabel(c.outcome),
  summary: c.summary, jobSheet: c.jobSheet, transcript: c.transcript,
});
const messageData = (m: typeof messages.$inferSelect) => ({
  when: when(m.sentAt ?? m.dueAt), what: messageLabel(m), status: m.status, to: m.to, subject: m.subject, text: m.text,
});
const inboxData = (i: typeof inboxItems.$inferSelect) => ({ when: when(i.createdAt), kind: i.kind, text: i.body, details: i.data, done: !!i.doneAt });
const callBackData = (c: typeof callbacks.$inferSelect) => ({ when: when(c.startedAt ?? c.dueAt), status: c.status });

function allowed(user: SessionUser, businessId: string) {
  if (!can(user, 'managePersonalData')) throw new ForbiddenError();
  resolveBusinessId(user, businessId);
}

/** Turns nested data into headings and lists anyone can read. Everything is escaped. */
function readable(v: unknown): string {
  if (v === null || v === undefined || v === '') return '<span class="none">none</span>';
  if (Array.isArray(v)) return v.length ? `<ul>${v.map((x) => `<li>${readable(x)}</li>`).join('')}</ul>` : '<span class="none">none</span>';
  if (typeof v === 'object') {
    const label = (k: string) => { const t = k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return t[0].toUpperCase() + t.slice(1); };
    const rows = Object.entries(v).filter(([, x]) => x !== null && x !== undefined && x !== '');
    return rows.length ? `<dl>${rows.map(([k, x]) => `<dt>${escapeHtml(label(k))}</dt><dd>${readable(x)}</dd>`).join('')}</dl>` : '<span class="none">none</span>';
  }
  return escapeHtml(typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)).replace(/\n/g, '<br>');
}

const page = (title: string, sections: [string, unknown][]) => `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:760px;margin:32px auto;padding:0 16px;color:#222}dt{font-weight:600}dd{margin:0 0 8px 16px}li{margin-bottom:12px}.none{color:#777}</style>
</head><body><h1>${escapeHtml(title)}</h1>
${sections.map(([h, v]) => `<h2>${escapeHtml(h)}</h2>\n${readable(v)}`).join('\n')}
</body></html>
`;

/** Everything held about one client. A call that someone else made about them gives only its date and outcome. */
export async function clientFiles(db: Db, store: RecordingStore, user: SessionUser, businessId: string, clientId: string): Promise<AsyncIterable<ExportFile>> {
  allowed(user, businessId);
  if (!UUID.test(clientId)) throw new NotFoundError();
  const [row] = await db.select({ c: clients, business: businesses.name }).from(clients).innerJoin(businesses, eq(businesses.id, clients.businessId))
    .where(and(eq(clients.id, clientId), eq(clients.businessId, businessId), ne(clients.phone, DELETED)));
  if (!row) throw new NotFoundError();
  const { c, business } = row;
  const theirs = await bookingRows(db, businessId).where(and(eq(bookings.businessId, businessId), eq(bookings.clientId, c.id))).orderBy(asc(bookings.startsAt));
  const all = await callsOf(db, businessId, c);
  const own = all.filter((x) => (x.clientId === c.id && (x.fromNumber === c.phone || x.fromNumber === 'withheld')) || (!x.clientId && x.fromNumber === c.phone));
  const others = new Set(all.filter((x) => !own.includes(x)).map((x) => x.id));
  const sent = theirs.length ? await db.select().from(messages).where(and(
    eq(messages.businessId, businessId), eq(messages.audience, 'client'), inArray(messages.bookingId, theirs.map((b) => b.b.id)),
  )).orderBy(asc(messages.createdAt)) : [];
  const inbox = (await db.select().from(inboxItems).where(and(eq(inboxItems.businessId, businessId), eq(inboxItems.clientId, c.id))).orderBy(asc(inboxItems.createdAt)))
    .filter((i) => !i.callId || !others.has(i.callId));
  const rung = await db.select().from(callbacks).where(and(eq(callbacks.businessId, businessId), eq(callbacks.clientId, c.id))).orderBy(asc(callbacks.createdAt));
  const data = {
    business,
    client: { name: c.name, phone: displayPhone(c.phone), email: c.email, address: c.address, notes: c.notes, since: when(c.createdAt) },
    bookings: theirs.map(bookingData),
    calls: all.map((x) => (others.has(x.id) ? { when: when(x.startedAt), outcome: outcomeLabel(x.outcome), note: 'Someone else rang about their booking, or used their phone' } : callData(x))),
    messagesSent: sent.map(messageData),
    notesForTheBusiness: inbox.map(inboxData),
    callBacks: rung.map(callBackData),
  };
  return (async function* () {
    yield textFile('summary.html', () => page(`What ${business} holds about ${c.name}`, [
      ['Their details', data.client], ['Bookings', data.bookings], ['Calls', data.calls.map((x) => ('transcript' in x ? { ...x, transcript: x.transcript?.map((l) => `${l.speaker === 'agent' ? 'Receptionist' : 'Caller'}: ${l.text}`) } : x))],
      ['Messages sent to them', data.messagesSent], ['Messages they left', data.notesForTheBusiness], ['Calls back to them', data.callBacks],
    ]));
    yield textFile('data.json', () => json(data));
    yield* recordings(store, own);
  })();
}

/** A leading = + - or @ makes a spreadsheet run the cell; an apostrophe makes it plain text. */
const cell = (v: string | null) => {
  const s = (v ?? '').replace(/^(?=[=+\-@\t\r])/, "'");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (head: string[], rows: (string | null)[][]) => `\uFEFF${[head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

/** Everything a business would want to take away: its clients, diary, calls and recordings. */
export async function businessFiles(db: Db, store: RecordingStore, user: SessionUser, businessId: string): Promise<AsyncIterable<ExportFile>> {
  allowed(user, businessId);
  const [business] = UUID.test(businessId) ? await db.select().from(businesses).where(eq(businesses.id, businessId)) : [];
  if (!business) throw new NotFoundError();
  const people = await db.select().from(clients).where(and(eq(clients.businessId, businessId), ne(clients.phone, DELETED))).orderBy(asc(clients.name));
  const diary = await bookingRows(db, businessId).where(eq(bookings.businessId, businessId)).orderBy(asc(bookings.startsAt));
  const rang = await db.select().from(calls).where(eq(calls.businessId, businessId)).orderBy(asc(calls.startedAt));
  const sent = await db.select().from(messages).where(and(eq(messages.businessId, businessId), eq(messages.audience, 'client'))).orderBy(asc(messages.createdAt));
  const inbox = await db.select().from(inboxItems).where(eq(inboxItems.businessId, businessId)).orderBy(asc(inboxItems.createdAt));
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const number = (c: CallRow) => (c.fromNumber === DELETED ? 'Deleted caller' : displayPhone(c.fromNumber));
  return (async function* () {
    yield textFile('clients.csv', () => csv(['Name', 'Phone', 'Email', 'Address', 'Notes'], people.map((p) => [p.name, displayPhone(p.phone), p.email, p.address, p.notes])));
    yield textFile('bookings.csv', () => csv(['When', 'Client', 'Phone', 'Service', 'With', 'Status', 'Caller notes', 'Your notes'],
      diary.map((r) => [when(r.b.startsAt), r.client, r.phone === DELETED ? '' : displayPhone(r.phone), r.service, r.staffName, r.b.status, r.b.clientNotes, r.b.ownerNotes])));
    yield textFile('calls.csv', () => csv(['When', 'Client', 'Number', 'Outcome', 'Length', 'Summary'],
      rang.map((c) => [when(c.startedAt), (c.clientId && nameOf.get(c.clientId)) || '', number(c), outcomeLabel(c.outcome), length(c.durationSeconds), c.summary])));
    yield textFile('data.json', () => json({
      business: business.name,
      clients: people.map((p) => ({ name: p.name, phone: displayPhone(p.phone), email: p.email, address: p.address, notes: p.notes, since: when(p.createdAt) })),
      bookings: diary.map((r) => ({ client: r.client, ...bookingData(r) })),
      calls: rang.map((c) => ({ client: (c.clientId && nameOf.get(c.clientId)) || null, number: number(c), ...callData(c) })),
      inbox: inbox.map((i) => ({ client: (i.clientId && nameOf.get(i.clientId)) || null, ...inboxData(i) })),
      messagesToClients: sent.map(messageData),
    }));
    yield* recordings(store, rang);
  })();
}

const notFound = () => new Response('Not found', { status: 404 });

async function download(name: string, now: Date, files: () => Promise<AsyncIterable<ExportFile>>, record: () => Promise<void>): Promise<Response> {
  let list;
  try { list = await files(); } catch (e) {
    if (e instanceof NotFoundError || e instanceof ForbiddenError) return notFound();
    throw e;
  }
  await record();
  return new Response(zipStream(list), { headers: {
    'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${name}-${localDate(now)}.zip"`, 'Cache-Control': 'private, no-store',
  } });
}

/** The reply to a request for a client's data; anyone who may not have it is told there is nothing there. */
export async function clientDownload(db: Db, store: RecordingStore, user: SessionUser | null, clientId: string, now: Date): Promise<Response> {
  const [c] = user && UUID.test(clientId) ? await db.select({ businessId: clients.businessId }).from(clients).where(eq(clients.id, clientId)) : [];
  if (!user || !c) return notFound();
  return download('client-data', now, () => clientFiles(db, store, user, c.businessId, clientId), () => logAccess(db, user, c.businessId, 'client.downloaded', clientId, now));
}

export async function businessDownload(db: Db, store: RecordingStore, user: SessionUser | null, businessId: string, now: Date): Promise<Response> {
  if (!user) return notFound();
  return download('business-data', now, () => businessFiles(db, store, user, businessId), () => logAccess(db, user, businessId, 'business.downloaded', null, now));
}
