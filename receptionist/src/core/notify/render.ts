/**
 * Writes a message at the moment it is sent, from the booking and call as they are then. A message that is no longer
 * true, or has nobody to go to, comes back as a reason to skip it instead.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@/db/client';
import {
  bookings, businesses, callbacks, calls, clients, services, staff,
  type Booking, type CallRow, type Client, type JobSheet, type Message, type Staff,
} from '@/db/schema';
import { outcomeLabel } from '../calls';
import { displayPhone, isUkMobile } from '../phone';
import { cut } from '../run';
import { formatDateTime, localDate } from '../time';
import { emailBody, smsText, type EmailPart } from './format';
import { billingRecipient, billingWords, isBilling } from '../billing/emails';
import { getCompany } from '../billing/company';
import { bookingIdsOf, type QueuedBooking } from './queue';
import { reportWords, weeklyReport } from './report';
import { textSenderFor } from './text-sender';
import { REMINDER_ENDS, atUk } from './timing';
import type { Content, MessageKind, Rendered } from './types';
import { GONE, Skip, type Ctx, type Words } from './words';

const CHANGED = 'The booking has changed since';
const PASSED = 'The booking time has passed';
const OFF = 'Switched off';
const NO_MOBILE = 'No mobile number', NO_EMAIL = 'No email address', BAD_EMAIL = "The email address doesn't look right";
/** Reasons that mean there was no way to reach someone. */
export const UNREACHABLE: string[] = [NO_MOBILE, NO_EMAIL, BAD_EMAIL];

type Job = { booking: Booking; client: Client; service: string; staff: Staff };

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const clip = (s: string, n: number) => { const t = oneLine(s); return t.length <= n ? t : `${cut(t, n - 3).trimEnd()}...`; };
const list = (...xs: (string | null | undefined)[]) => xs.filter(Boolean).join(', ');
const when = (d: Date) => formatDateTime(d);

/** The postcode if there is one, otherwise the start of the address. */
function place(...sources: (string | null | undefined)[]): string | null {
  const text = sources.find((x) => x?.trim());
  const code = text && /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i.exec(text);
  return code ? `${code[1]} ${code[2]}`.toUpperCase() : text ? clip(text, 60) : null;
}

async function loadJobs(c: Ctx, ids: string[]): Promise<Job[]> {
  if (!ids.length) return [];
  const rows = await c.db.select({ booking: bookings, client: clients, service: services.name, staff }).from(bookings)
    .innerJoin(clients, eq(clients.id, bookings.clientId)).innerJoin(services, eq(services.id, bookings.serviceId)).innerJoin(staff, eq(staff.id, bookings.staffId))
    .where(and(eq(bookings.businessId, c.business.id), inArray(bookings.id, ids)));
  return rows.sort((a, b) => ids.indexOf(a.booking.id) - ids.indexOf(b.booking.id));
}

async function loadCall(c: Ctx): Promise<{ call: CallRow; client: Client | null }> {
  const [row] = c.m.callId ? await c.db.select({ call: calls, client: clients }).from(calls).leftJoin(clients, eq(clients.id, calls.clientId))
    .where(and(eq(calls.id, c.m.callId), eq(calls.businessId, c.business.id))) : [];
  if (!row) throw new Skip(GONE);
  return row;
}

/** The one booking a message is about, still as it was when the message was queued. */
async function currentJob(c: Ctx, status: Booking['status']): Promise<Job> {
  const [job] = await loadJobs(c, c.m.bookingId ? [c.m.bookingId] : []);
  if (!job) throw new Skip(GONE);
  const { startsAt, staffId } = c.m.data as { startsAt: string; staffId: string };
  const b = job.booking;
  if (b.status !== status || (status === 'booked' && (b.startsAt.toISOString() !== startsAt || b.staffId !== staffId))) throw new Skip(CHANGED);
  if (b.startsAt <= c.now) throw new Skip(PASSED);
  return job;
}

// ---- Clients

async function clientWords(c: Ctx): Promise<{ words: Words; to: Client }> {
  const kind = c.m.kind as MessageKind;
  const cancelled = kind === 'client.cancelled';
  const j = await currentJob(c, cancelled ? 'cancelled' : 'booked');
  if (kind === 'client.reminder' && c.now >= atUk(localDate(c.m.dueAt), REMINDER_ENDS)) throw new Skip('Too late for a reminder');
  const service = c.business.privateMessages ? null : clip(j.service, 60);
  const time = when(j.booking.startsAt), withStaff = `with ${clip(j.staff.name, 40)}`;
  const said: Partial<Record<MessageKind, string>> = {
    'client.booked': `you're booked for ${list(service, time)} ${withStaff}`,
    'client.moved': `your booking is now ${time} ${withStaff}`,
    'client.reminder': `a reminder of your booking tomorrow, ${time} ${withStaff}`,
    'client.cancelled': `your booking on ${time} is cancelled`,
  };
  const line = c.business.phoneNumber ?? c.business.usualNumber, phone = line && displayPhone(line);
  const tail = `${cancelled ? 'To book again' : 'To change it'}, ${phone ? `call ${phone}` : 'please contact us'}.`;
  const rows: [string, string][] = [['When', time], ...(service ? [['Service', j.service] as [string, string]] : []), ['With', j.staff.name]];
  return { to: j.client, words: { head: `${clip(c.business.name, 50)}: ${said[kind]}`, tail, parts: [{ rows }, { text: tail }] } };
}

// ---- Staff and owner

const who = (cl: Client): EmailPart => ({ heading: 'Contact', rows: [
  ['Name', oneLine(cl.name)], ['Phone', displayPhone(cl.phone)], ...(cl.email ? [['Email', cl.email] as [string, string]] : []),
  ...(cl.address ? [['Address', cl.address] as [string, string]] : []),
] });
/** For private businesses: enough to know who and when, and nothing about why. */
const privateWho = (cl: Client): EmailPart => ({ rows: [['Name', oneLine(cl.name)], ['Phone', displayPhone(cl.phone)]] });

const sheetParts = (s: JobSheet): EmailPart[] => [
  { text: s.headline }, { heading: 'What they want', text: s.wants }, { heading: 'To do', list: s.todo }, { heading: 'Where', text: s.where ?? '' },
  { heading: 'When', text: s.when ?? '' }, { heading: 'Details', rows: s.details.map((d) => [d.label, d.value]) }, { heading: 'We told them', list: s.promised },
];

const jobParts = (j: Job): EmailPart[] => [
  { rows: [['When', when(j.booking.startsAt)], ['Service', j.service], ['With', j.staff.name]] },
  { heading: 'Notes', text: j.booking.clientNotes ?? '' },
  { heading: 'Details', rows: Object.entries(j.booking.callerAnswers) },
  who(j.client),
];

const VERBS = { booked: 'Booked', rescheduled: 'Moved', cancelled: 'Cancelled' } as const;
/** What a call last did to a booking. */
function verbFor(call: CallRow, bookingId: string): keyof typeof VERBS {
  const a = call.actions.findLast((x) => 'bookingId' in x && x.bookingId === bookingId);
  return a && a.kind in VERBS ? a.kind as keyof typeof VERBS : 'booked';
}

function recipient(c: Ctx, member: Staff | undefined): Staff {
  if (!member) throw new Skip(GONE);
  if (!member.active || !member.sendJobSheets) throw new Skip(OFF);
  return member;
}

async function staffWords(c: Ctx): Promise<{ words: Words; to: Staff }> {
  const [found] = c.m.staffId ? await c.db.select().from(staff).where(and(eq(staff.id, c.m.staffId), eq(staff.businessId, c.business.id))) : [];
  const to = recipient(c, found);
  if (c.m.kind === 'staff.sheet') return { to, words: await staffSheet(c, to) };
  if (c.m.kind === 'staff.gone') return { to, words: await staffGone(c, to) };
  const j = await currentJob(c, c.m.kind === 'staff.cancelled' ? 'cancelled' : 'booked');
  const data = c.m.data as { staffId: string; previousStaffId?: string };
  const newToThem = c.m.kind === 'staff.booked' || (c.m.kind === 'staff.moved' && !!data.previousStaffId && data.previousStaffId !== data.staffId);
  const label = newToThem ? 'New booking' : c.m.kind === 'staff.moved' ? 'Moved' : 'Cancelled';
  return { to, words: staffLine(c, label, j, null) };
}

function staffLine(c: Ctx, label: 'New booking' | 'Moved' | 'Cancelled', j: Job, sheet: JobSheet | null, more = ''): Words {
  const priv = c.business.privateMessages;
  const time = `${label === 'Moved' ? 'now ' : ''}${when(j.booking.startsAt)}`;
  const where = priv || label === 'Cancelled' ? null : place(sheet?.where, j.client.address);
  return {
    head: `${label}: ${list(clip(j.client.name, 50), priv ? null : clip(j.service, 60), time, where)}${more}`,
    tail: label === 'New booking' ? displayPhone(j.client.phone) : undefined,
    parts: priv ? [{ rows: [['When', when(j.booking.startsAt)], ['With', j.staff.name]] }, privateWho(j.client)] : jobParts(j),
  };
}

async function staffGone(c: Ctx, to: Staff): Promise<Words> {
  const [j] = await loadJobs(c, c.m.bookingId ? [c.m.bookingId] : []);
  if (!j) throw new Skip(GONE);
  if (j.booking.staffId === to.id) throw new Skip(CHANGED);
  const d = c.m.data as { startsAt: string; previousStartsAt?: string };
  const time = new Date(d.previousStartsAt ?? d.startsAt); // the time they knew
  if (time <= c.now) throw new Skip(PASSED);
  return { head: `No longer yours: ${clip(j.client.name, 50)}, ${when(time)}`, parts: [{ text: 'You no longer need to do this booking.' }] };
}

async function staffSheet(c: Ctx, to: Staff): Promise<Words> {
  const { call } = await loadCall(c);
  const queued = (c.m.data as { bookings: QueuedBooking[] }).bookings;
  const jobs = await loadJobs(c, bookingIdsOf(call));
  const mine = jobs.filter((j) => j.booking.staffId === to.id && queued.some((q) =>
    q.id === j.booking.id && q.startsAt === j.booking.startsAt.toISOString() && q.status === j.booking.status)
    // Cancelled by hand since the call: they never heard of it, so there is nothing to tell them.
    && (j.booking.status !== 'cancelled' || verbFor(call, j.booking.id) === 'cancelled'));
  if (!mine.length) throw new Skip(CHANGED);
  const onlyTheirs = jobs.every((j) => j.booking.staffId === to.id);
  const sheet = onlyTheirs ? call.jobSheet : null; // a sheet covering someone else's booking stays with the owner
  const [first] = mine;
  const label = (j: Job) => {
    const verb = verbFor(call, j.booking.id);
    if (verb === 'cancelled') return 'Cancelled';
    return verb === 'booked' || queued.find((q) => q.id === j.booking.id)?.newToThem ? 'New booking' : 'Moved';
  };
  const words = staffLine(c, label(first), first, sheet, mine.length > 1 ? `, and ${mine.length - 1} more` : '');
  const rest = mine.slice(1).flatMap((j) => staffLine(c, label(j), j, null).parts);
  const useSheet = sheet && !c.business.privateMessages;
  return { ...words, parts: [...(useSheet ? sheetParts(sheet) : []), ...words.parts, ...rest] };
}

async function ownerCall(c: Ctx): Promise<Words> {
  const { call, client } = await loadCall(c);
  const priv = c.business.privateMessages, sheet = call.jobSheet;
  const jobs = await loadJobs(c, bookingIdsOf(call));
  const link = `${c.baseUrl}/b/${c.business.slug}/calls/${call.id}`;
  const prefix = call.direction === 'outbound' ? 'Call-back - ' : '';
  const state = (j: Job) => {
    const verb = verbFor(call, j.booking.id);
    return verb !== 'cancelled' && j.booking.status === 'cancelled' ? `${VERBS[verb]}, since cancelled` : VERBS[verb];
  };
  const person = client ?? jobs[0]?.client ?? null;
  const caller = person && person.name !== 'Unknown caller' ? clip(person.name, 50)
    : call.fromNumber === 'withheld' ? 'withheld number' : displayPhone(call.fromNumber);

  let head: string;
  if (jobs.length) {
    const [j] = jobs;
    head = `${state(j)}: ${list(clip(j.client.name, 50), priv ? null : clip(j.service, 60),
      `${when(j.booking.startsAt)} with ${clip(j.staff.name, 40)}`, priv ? null : place(sheet?.where, j.client.address))}`;
    if (jobs.length > 1) head += `, and ${jobs.length - 1} more`;
  } else {
    head = `${outcomeLabel(call.outcome)}: ${priv || !sheet ? caller : oneLine(sheet.headline).replace(/\.+$/, '')}`;
  }
  const [back] = await c.db.select({ status: callbacks.status }).from(callbacks).where(eq(callbacks.callId, call.id));
  const after = back?.status === 'queued' ? "We'll ring them back." : undefined;
  const booked: EmailPart = { heading: 'Bookings', list: jobs.map((j) =>
    `${state(j)}: ${list(priv ? oneLine(j.client.name) : j.service, when(j.booking.startsAt))} with ${j.staff.name}`) };
  return {
    head: prefix + head, after, tail: link,
    parts: [
      { text: after ?? '' }, ...(priv || !sheet ? [] : sheetParts(sheet)), booked,
      ...(person ? [priv ? privateWho(person) : who(person)] : [{ rows: [['Phone', caller]] as [string, string][] }]),
      { link: { label: 'Open the call', url: link } },
    ],
  };
}

async function ownerWeekly(c: Ctx): Promise<Words> {
  const report = await weeklyReport(c.db, c.business.id, (c.m.data as { weekStart: string }).weekStart);
  const words = reportWords(report, `${c.baseUrl}/b/${c.business.slug}/calls`);
  if (!words) throw new Skip('Nothing happened that week');
  return words;
}

// ---- Putting it together

function address(c: Ctx, to: { mobile: string | null; email: string | null }): string {
  if (c.m.channel === 'sms') {
    if (!to.mobile || !isUkMobile(to.mobile)) throw new Skip(NO_MOBILE);
    return to.mobile;
  }
  if (!to.email?.trim()) throw new Skip(NO_EMAIL);
  const ok = z.string().email().safeParse(to.email.trim());
  if (!ok.success) throw new Skip(BAD_EMAIL);
  return ok.data;
}

async function compose(c: Ctx): Promise<Content> {
  const { business: b, m } = c;
  let to: string, words: Words;
  if (m.audience === 'client') {
    const r = await clientWords(c);
    [to, words] = [address(c, { mobile: r.to.phone, email: r.to.email }), r.words];
  } else if (m.audience === 'staff') {
    const r = await staffWords(c);
    [to, words] = [address(c, r.to), r.words];
  } else if (isBilling(m.kind)) {
    // From the founder's company, not the business: the business is the one being billed.
    to = address(c, { mobile: null, email: await billingRecipient(c) });
    words = await billingWords(c);
    return { to, fromName: oneLine((await getCompany(c.db)).name) || 'AI receptionist', sender: null, replyTo: null, subject: clip(words.head, 200), ...emailBody(oneLine(words.head), words.parts) };
  } else {
    const weekly = m.kind === 'owner.weekly';
    if (!b.notificationPrefs[weekly ? 'weeklyReport' : m.channel]) throw new Skip(OFF);
    to = address(c, { mobile: b.notifyMobile, email: b.notifyEmail });
    words = weekly ? await ownerWeekly(c) : await ownerCall(c);
  }
  const from = { to, fromName: oneLine(b.name), sender: m.channel === 'sms' ? textSenderFor(b) : null, replyTo: b.notifyEmail };
  if (m.channel === 'sms') return { ...from, subject: null, text: smsText([`${words.head}.`, words.after].filter(Boolean).join(' '), words.tail), html: null };
  return { ...from, subject: clip(words.head, 200), ...emailBody(oneLine(words.head), words.parts) };
}

/** What is still sent once a business has closed: that it has, and that it still owes something. */
const WHEN_CLOSED = ['owner.closing', 'owner.payment-failed', 'founder.payment-failed'];

export async function render(db: Db, m: Message, now: Date, baseUrl: string): Promise<Rendered> {
  const [business] = await db.select().from(businesses).where(eq(businesses.id, m.businessId));
  try {
    if (!business) throw new Skip(GONE);
    if (business.closedAt && !WHEN_CLOSED.includes(m.kind)) throw new Skip('The business has closed');
    return { send: await compose({ db, m, now, baseUrl: baseUrl.replace(/\/+$/, ''), business }) };
  } catch (e) {
    if (e instanceof Skip) return { skip: e.message };
    throw e;
  }
}
