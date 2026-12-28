/**
 * Deletes a person: a client, or a caller who never became one. What stays is the date, length and outcome of their
 * calls, so bills still add up, and their past bookings under one shared "Deleted client".
 */
import { and, desc, eq, exists, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { bookings, callbacks, calls, clients, inboxItems, messages, outbox, type CallRow, type Client } from '@/db/schema';
import { can, resolveBusinessId, type SessionUser } from '../access';
import { DELETED, DELETED_NAME } from '../clients';
import { ForbiddenError, NotFoundError } from '../errors';
import { ValidationError } from '../setup';
import { formatDateTime } from '../time';
import { recordingKey, type RecordingStore } from '../voice/recordings';
import { logAccess } from './access-log';
import { noteDeletion } from './deletion-list';
import { sameName } from './names';

export { sameName };

const ON_THE_PHONE = 'They are on the phone now. Try again when the call has ended.';
const UUID = /^[0-9a-f-]{36}$/i;

function allowed(actor: SessionUser, businessId: string) {
  if (!can(actor, 'managePersonalData')) throw new ForbiddenError();
  resolveBusinessId(actor, businessId);
}

/**
 * Removes everything said on these calls. If it stops part way, running it again finishes it: the calls are marked
 * first, so nothing that finishes late can write to them, then the recordings go, and only then what links to them.
 */
export async function eraseCalls(db: Db, store: RecordingStore, businessId: string, callIds: string[], now: Date): Promise<void> {
  if (!callIds.length) return;
  const these = and(eq(calls.businessId, businessId), inArray(calls.id, callIds));
  const marked = await db.update(calls).set({
    erasedAt: sql`coalesce(${calls.erasedAt}, ${now.toISOString()}::timestamptz)`, status: 'ended', summaryStatus: 'none', recordingUrl: null,
  }).where(these).returning({ id: calls.id });
  const ids = marked.map((c) => c.id);
  if (!ids.length) return;
  for (const id of ids) await store.delete(recordingKey(id));
  await db.transaction(async (tx) => {
    // Events first: whoever is dealing with one holds it, so any messages it makes exist before they are deleted here.
    await tx.update(outbox).set({ processedAt: now }).where(and(
      eq(outbox.businessId, businessId), isNull(outbox.processedAt), eq(outbox.kind, 'call.summarised'), inArray(sql`${outbox.payload}->>'callId'`, ids),
    ));
    await tx.delete(inboxItems).where(and(eq(inboxItems.businessId, businessId), inArray(inboxItems.callId, ids)));
    await tx.delete(callbacks).where(and(eq(callbacks.businessId, businessId), inArray(callbacks.callId, ids)));
    // A client's own message about their booking says nothing about anyone else on the call. It goes when that client does.
    await tx.delete(messages).where(and(eq(messages.businessId, businessId), inArray(messages.callId, ids), or(ne(messages.audience, 'client'), isNull(messages.bookingId))));
    await tx.update(calls).set({
      clientId: null, fromNumber: DELETED, transcript: null, jobSheet: null, summary: null, toolResults: {}, actions: [], recordingPath: null, summaryClaimedAt: null,
    }).where(inArray(calls.id, ids));
  });
}

type Person = { id: string; phone: string };

/** Calls linked to the client, from their number, or that made, changed or asked about one of their bookings from any phone; not those already blank. */
export const callsOf = (db: Db, businessId: string, c: Person) => {
  const theirs = and(eq(bookings.businessId, businessId), eq(bookings.clientId, c.id));
  return db.select().from(calls).where(and(eq(calls.businessId, businessId), ne(calls.fromNumber, DELETED), or(
    eq(calls.clientId, c.id), eq(calls.fromNumber, c.phone),
    exists(db.select({ id: bookings.id }).from(bookings).where(and(theirs, or(
      eq(bookings.callId, calls.id),
      sql`exists (select 1 from jsonb_array_elements(${calls.actions}) a where a->>'bookingId' = ${bookings.id}::text)`,
      sql`position(${bookings.id}::text in ${calls.toolResults}::text) > 0`, // it was read out to them
    )))),
  ))).orderBy(calls.startedAt);
};

async function refuseIfRinging(db: Db, businessId: string, phone: string) {
  const [ringing] = await db.select({ id: callbacks.id }).from(callbacks)
    .where(and(eq(callbacks.businessId, businessId), eq(callbacks.phone, phone), eq(callbacks.status, 'dialling'))).limit(1);
  if (ringing) throw new ValidationError(ON_THE_PHONE);
}

/** Refuses while anyone who expected a booking still to come has yet to hear it is cancelled: the news would be deleted too. */
async function refuseIfUntold(db: Db, businessId: string, c: Person, theirCalls: CallRow[], now: Date) {
  const off = (await db.select({ id: bookings.id }).from(bookings).where(and(
    eq(bookings.businessId, businessId), eq(bookings.clientId, c.id), eq(bookings.status, 'cancelled'), gt(bookings.startsAt, now),
  ))).map((b) => b.id);
  if (!off.length) return;
  // Staff hear about a booking cancelled by phone in that call's job sheet.
  const by = theirCalls.filter((x) => x.actions.some((a) => a.kind === 'cancelled' && off.includes(a.bookingId)));
  const callIds = by.map((x) => x.id);
  const [event] = await db.select({ id: outbox.id }).from(outbox).where(and(eq(outbox.businessId, businessId), isNull(outbox.processedAt), or(
    and(eq(outbox.kind, 'booking.cancelled'), inArray(sql`${outbox.payload}->>'bookingId'`, off)),
    callIds.length ? and(eq(outbox.kind, 'call.summarised'), inArray(sql`${outbox.payload}->>'callId'`, callIds)) : undefined,
  ))).limit(1);
  const [last] = await db.select({ dueAt: messages.dueAt }).from(messages).where(and(
    eq(messages.businessId, businessId), inArray(messages.status, ['queued', 'sending']),
    or(
      and(inArray(messages.kind, ['client.cancelled', 'staff.cancelled']), inArray(messages.bookingId, off)),
      callIds.length ? and(eq(messages.kind, 'staff.sheet'), inArray(messages.callId, callIds)) : undefined,
    ),
  )).orderBy(desc(messages.dueAt)).limit(1);
  if (!event && !last && !by.some((x) => x.summaryStatus === 'pending')) return;
  const when = last && last.dueAt > now ? `after ${formatDateTime(last.dueAt)}` : 'in a few minutes';
  throw new ValidationError(`We're still telling people that their booking is cancelled. Try again ${when}.`);
}

/** Someone else may have asked for something of their own on a call that goes with this client. */
async function refuseIfOthersWait(db: Db, businessId: string, c: Person, callIds: string[]) {
  if (!callIds.length) return;
  const [open] = await db.select({ name: clients.name }).from(inboxItems).innerJoin(clients, eq(clients.id, inboxItems.clientId))
    .where(and(eq(inboxItems.businessId, businessId), inArray(inboxItems.callId, callIds), ne(inboxItems.clientId, c.id), isNull(inboxItems.doneAt))).limit(1);
  if (open) throw new ValidationError(`${open.name || 'Someone'} asked for something on a call that was also about this client. Deal with it in the inbox first.`);
}

/** Their calls, unless they still need something from us: then it says what to do first. */
async function readyToErase(db: Db, businessId: string, c: Person, now: Date): Promise<string[]> {
  const [next] = await db.select({ startsAt: bookings.startsAt }).from(bookings)
    .where(and(eq(bookings.businessId, businessId), eq(bookings.clientId, c.id), eq(bookings.status, 'booked'), gt(bookings.endsAt, now)))
    .orderBy(bookings.startsAt).limit(1);
  if (next) throw new ValidationError(`Cancel their booking on ${formatDateTime(next.startsAt)} first`);
  await refuseIfRinging(db, businessId, c.phone);
  const rows = await callsOf(db, businessId, c);
  if (rows.some((r) => r.status === 'in_progress')) throw new ValidationError(ON_THE_PHONE);
  await refuseIfUntold(db, businessId, c, rows, now);
  const ids = rows.map((r) => r.id);
  await refuseIfOthersWait(db, businessId, c, ids);
  return ids;
}

/** The one client who stands in for everyone deleted from this business. */
async function deletedClient(tx: Db, businessId: string): Promise<string> {
  await tx.insert(clients).values({ businessId, name: DELETED_NAME, phone: DELETED }).onConflictDoNothing();
  const [c] = await tx.select({ id: clients.id }).from(clients).where(and(eq(clients.businessId, businessId), eq(clients.phone, DELETED)));
  return c.id;
}

/** Removes the client and everything but their calls. Their past bookings go to "Deleted client". */
export async function removeClient(tx: Db, c: Client, now: Date): Promise<void> {
  const { businessId } = c;
  const theirs = (await tx.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.businessId, businessId), eq(bookings.clientId, c.id)))).map((b) => b.id);
  if (theirs.length) {
    await tx.update(outbox).set({ processedAt: now }).where(and(
      eq(outbox.businessId, businessId), isNull(outbox.processedAt), inArray(sql`${outbox.payload}->>'bookingId'`, theirs),
    ));
  }
  const sentTo = [c.phone, ...(c.email?.trim() ? [c.email.trim().toLowerCase()] : [])];
  await tx.delete(messages).where(and(eq(messages.businessId, businessId), or(
    theirs.length ? inArray(messages.bookingId, theirs) : undefined,
    and(eq(messages.audience, 'client'), inArray(sql`lower(${messages.to})`, sentTo)),
  )));
  await tx.delete(inboxItems).where(and(eq(inboxItems.businessId, businessId), eq(inboxItems.clientId, c.id)));
  await tx.delete(callbacks).where(and(eq(callbacks.businessId, businessId), or(eq(callbacks.clientId, c.id), eq(callbacks.phone, c.phone))));
  if (theirs.length) {
    await tx.update(bookings).set({ clientId: await deletedClient(tx, businessId), clientNotes: null, callerAnswers: {}, ownerNotes: null })
      .where(inArray(bookings.id, theirs));
  }
  await tx.delete(clients).where(eq(clients.id, c.id));
}

/** Deletes a client. Their name must be typed first: it cannot be undone. Safe to run again if it stops part way. */
export async function eraseClient(db: Db, store: RecordingStore, actor: SessionUser, businessId: string, clientId: string, typedName: string, now: Date): Promise<void> {
  allowed(actor, businessId);
  if (!UUID.test(clientId)) throw new NotFoundError();
  const who = and(eq(clients.id, clientId), eq(clients.businessId, businessId), ne(clients.phone, DELETED));
  const [client] = await db.select().from(clients).where(who);
  if (!client) throw new NotFoundError();
  if (!sameName(typedName, client.name)) throw new ValidationError("Type the client's name to confirm");

  const callIds = await readyToErase(db, businessId, client, now);
  await noteDeletion(store, { at: now.toISOString(), businessId, callIds, clientId });
  await eraseCalls(db, store, businessId, callIds, now);

  await db.transaction(async (t) => {
    const tx = t as unknown as Db;
    // Held until the end, so nobody can book them in or link a new call to them meanwhile.
    const [c] = await tx.select().from(clients).where(who).for('update');
    if (!c) return;
    if ((await readyToErase(tx, businessId, c, now)).length) throw new ValidationError('They have just rung. Try again.');
    await removeClient(tx, c, now);
  });
  await logAccess(db, actor, businessId, 'client.deleted', clientId, now);
}

/** Deletes a caller who never became a client: all their calls, or only this one if they withheld their number. */
export async function eraseCaller(db: Db, store: RecordingStore, actor: SessionUser, businessId: string, callId: string, typed: string, now: Date): Promise<void> {
  allowed(actor, businessId);
  if (!UUID.test(callId)) throw new NotFoundError();
  const [call] = await db.select().from(calls).where(and(eq(calls.id, callId), eq(calls.businessId, businessId)));
  if (!call || call.fromNumber === DELETED) throw new NotFoundError();
  const withheld = call.fromNumber === 'withheld';
  const [client] = withheld ? [] : await db.select({ id: clients.id }).from(clients).where(and(eq(clients.businessId, businessId), eq(clients.phone, call.fromNumber)));
  if (call.clientId || client) throw new ValidationError('This caller is a client now. Delete them from their client page.');
  if (!sameName(typed, 'delete')) throw new ValidationError('Type delete to confirm');
  if (!withheld) await refuseIfRinging(db, businessId, call.fromNumber);
  const theirs = await db.select({ id: calls.id, status: calls.status }).from(calls).where(and(
    eq(calls.businessId, businessId), withheld ? eq(calls.id, callId) : eq(calls.fromNumber, call.fromNumber), // even one where they booked for someone else
  ));
  if (theirs.some((c) => c.status === 'in_progress')) throw new ValidationError(ON_THE_PHONE);
  const callIds = theirs.map((c) => c.id);
  await noteDeletion(store, { at: now.toISOString(), businessId, callIds });
  await eraseCalls(db, store, businessId, callIds, now);
  await logAccess(db, actor, businessId, 'caller.deleted', callId, now);
}
