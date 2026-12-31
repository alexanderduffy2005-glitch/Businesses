/** What the phone agent can ask the server to do mid-call. Always for the business whose number was dialled. */
import { and, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '@/db/client';
import { bookings, businesses, calls, clients, inboxItems, services, staff, type Client } from '@/db/schema';
import { findSlots, createBooking, rescheduleBooking, cancelBooking } from '../bookings';
import { findOrCreateClient, InvalidPhoneError } from '../clients';
import { NotFoundError, RuleError, SlotTakenError, type RuleCode } from '../errors';
import { normaliseUkPhone } from '../phone';
import { addDays, localDateTime, spokenTime } from '../time';
import { recordAction, type ActiveCall } from './call-lifecycle';
import { TOOL_NAMES, type ToolName } from './types';

export type ActionContext = { db: Db; active: ActiveCall; callerNumber: string | null; now: Date };
export type ActionResult = { ok: true; say: string; data?: unknown } | { ok: false; error: string };

class MissingAnswersError extends Error {}

const RULE_MESSAGES: Record<RuleCode, string> = {
  min_notice: 'That is too soon to book.',
  cancel_notice: 'It is too late to cancel this booking online. Offer to take a message for the owner.',
  outside_hours: 'That time is outside opening hours.',
  max_days_ahead: 'That is too far ahead to book.',
  staff_cannot_do_service: 'That person does not do that service.',
};
const SOMETHING_WRONG = 'Sorry, something went wrong. Apologise and take a message instead.';

const id = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD');
const iso = z.string().datetime({ offset: true }).transform((v) => new Date(v));
const text = (max: number) => z.string().trim().min(1).max(max);
const answers = z.record(z.string().max(40), z.string().trim().max(300)).optional();

const SCHEMAS = {
  list_services: z.object({}),
  find_times: z.object({ serviceId: id, date: day, staffId: id.optional() }),
  book: z.object({
    serviceId: id, staffId: id, startsAt: iso, name: text(120), phone: z.string().max(40).optional(),
    email: z.string().max(200).optional(), address: z.string().max(300).optional(), notes: z.string().max(1000).optional(), answers,
  }),
  find_my_bookings: z.object({ name: text(120).optional(), date: day.optional() }),
  move_booking: z.object({ bookingId: id, startsAt: iso, staffId: id.optional(), name: text(120).optional() }),
  cancel_booking: z.object({ bookingId: id, name: text(120).optional() }),
  take_message: z.object({ name: z.string().max(120).optional(), message: text(2000) }),
  request_callback: z.object({ name: z.string().max(120).optional(), reason: text(1000), bestTime: z.string().max(200).optional() }),
  record_lead: z.object({ name: z.string().max(120).optional(), summary: text(2000), answers }),
} satisfies Record<ToolName, z.ZodType>;


async function callerClient(ctx: ActionContext): Promise<Client | null> {
  const phone = ctx.callerNumber ? normaliseUkPhone(ctx.callerNumber) : null;
  if (!phone) return null;
  const [c] = await ctx.db.select().from(clients).where(and(eq(clients.businessId, ctx.active.businessId), eq(clients.phone, phone)));
  return c ?? null;
}

/** The caller's client, created if their number is known; null when the number is withheld. */
async function clientForInbox(ctx: ActionContext, name?: string): Promise<string | null> {
  const phone = ctx.callerNumber ? normaliseUkPhone(ctx.callerNumber) : null;
  if (!phone) return null;
  return (await findOrCreateClient(ctx.db, ctx.active.businessId, { phone, name: name ?? '' })).id;
}

/** A first-time caller has no client when the call starts; link the one created during the call. */
async function linkCaller(ctx: ActionContext, clientId: string) {
  await ctx.db.update(calls).set({ clientId }).where(and(eq(calls.id, ctx.active.call.id), isNull(calls.clientId)));
}

type Upcoming = { bookingId: string; service: string; staffName: string; startsAt: Date; clientName: string };

async function upcoming(ctx: ActionContext, where: ReturnType<typeof and>): Promise<Upcoming[]> {
  return ctx.db.select({
    bookingId: bookings.id, service: services.name, staffName: staff.name, startsAt: bookings.startsAt, clientName: clients.name,
  }).from(bookings)
    .innerJoin(services, eq(services.id, bookings.serviceId))
    .innerJoin(staff, eq(staff.id, bookings.staffId))
    .innerJoin(clients, eq(clients.id, bookings.clientId))
    .where(and(eq(bookings.businessId, ctx.active.businessId), eq(bookings.status, 'booked'), gte(bookings.startsAt, ctx.now), where))
    .orderBy(bookings.startsAt);
}

/** A caller may change a booking if it is under their phone number, or they give the exact name on it. */
async function assertOwnBooking(ctx: ActionContext, bookingId: string, name?: string) {
  const [b] = await ctx.db.select({ phone: clients.phone, clientName: clients.name }).from(bookings)
    .innerJoin(clients, eq(clients.id, bookings.clientId))
    .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, ctx.active.businessId)));
  const phone = ctx.callerNumber ? normaliseUkPhone(ctx.callerNumber) : null;
  const byPhone = !!b && !!phone && b.phone === phone;
  const byName = !!b && !!name && b.clientName.trim().toLowerCase() === name.trim().toLowerCase();
  if (!byPhone && !byName) throw new NotFoundError();
}

type Handlers = { [K in ToolName]: (ctx: ActionContext, a: z.infer<typeof SCHEMAS[K]>) => Promise<ActionResult> };

const HANDLERS: Handlers = {
  async list_services(ctx) {
    const rows = await ctx.db.select().from(services).where(and(eq(services.businessId, ctx.active.businessId), eq(services.active, true)));
    const data = rows.map((s) => ({ serviceId: s.id, name: s.name, minutes: s.durationMinutes, price: s.priceText || 'price on request' }));
    return { ok: true, say: data.map((s) => `${s.name}, ${s.minutes} minutes, ${s.price}`).join('; '), data };
  },

  async find_times(ctx, a) {
    const slots = await findSlots(ctx.db, ctx.active.businessId, {
      serviceId: a.serviceId, staffId: a.staffId, from: localDateTime(a.date), to: localDateTime(addDays(a.date, 1)), limit: 3, now: ctx.now, actor: 'ai',
    });
    const names = new Map((await ctx.db.select({ id: staff.id, name: staff.name }).from(staff).where(eq(staff.businessId, ctx.active.businessId))).map((s) => [s.id, s.name]));
    const data = slots.map((s) => ({ staffId: s.staffId, staffName: names.get(s.staffId) ?? '', startsAt: s.start.toISOString(), spoken: `${spokenTime(s.start)} with ${names.get(s.staffId)}` }));
    return { ok: true, say: data.length ? `Free times: ${data.map((d) => d.spoken).join('; ')}` : 'There are no free times that day. Offer to check another day.', data };
  },

  async book(ctx, a) {
    const [biz] = await ctx.db.select().from(businesses).where(eq(businesses.id, ctx.active.businessId));
    const asked = biz.callerQuestions.filter((q) => q.required && (!q.serviceIds || q.serviceIds.includes(a.serviceId)));
    const missing = asked.filter((q) => !a.answers?.[q.label]?.trim()).map((q) => q.label);
    if (missing.length) throw new MissingAnswersError(`Missing: ${missing.join(', ')}`);
    const phone = a.phone || ctx.callerNumber;
    if (!phone) throw new InvalidPhoneError();
    const client = await findOrCreateClient(ctx.db, ctx.active.businessId, {
      phone, name: a.name, email: a.email, address: a.address,
      unverified: !ctx.callerNumber || normaliseUkPhone(phone) !== normaliseUkPhone(ctx.callerNumber),
    });
    const b = await createBooking(ctx.db, ctx.active.businessId, {
      clientId: client.id, serviceId: a.serviceId, staffId: a.staffId, startsAt: a.startsAt, source: 'ai', actor: 'ai',
      callId: ctx.active.call.id, clientNotes: a.notes ?? null, callerAnswers: a.answers ?? {}, now: ctx.now,
    });
    await linkCaller(ctx, client.id);
    await recordAction(ctx.db, ctx.active.call.id, { kind: 'booked', bookingId: b.id });
    return { ok: true, say: `Booked for ${spokenTime(b.startsAt)}.`, data: { bookingId: b.id } };
  },

  async find_my_bookings(ctx, a) {
    const own = await callerClient(ctx);
    let rows = own ? await upcoming(ctx, and(eq(bookings.clientId, own.id))) : [];
    const byPhone = rows.length > 0;
    if (!byPhone && a.name && a.date) {
      rows = await upcoming(ctx, and(
        sql`lower(${clients.name}) = ${a.name.trim().toLowerCase()}`,
        gte(bookings.startsAt, localDateTime(a.date)), lt(bookings.startsAt, localDateTime(addDays(a.date, 1))),
      ));
    }
    // Found by name alone the caller is not verified, so say only the time: what it is for may be medical.
    const data = rows.map((r) => byPhone
      ? { bookingId: r.bookingId, service: r.service, spoken: `${r.service} on ${spokenTime(r.startsAt)} with ${r.staffName}`, name: r.clientName }
      : { bookingId: r.bookingId, spoken: `A booking on ${spokenTime(r.startsAt)}` });
    return { ok: true, say: data.length ? data.map((d) => d.spoken).join('; ') : 'No upcoming bookings found.', data };
  },

  async move_booking(ctx, a) {
    await assertOwnBooking(ctx, a.bookingId, a.name);
    const b = await rescheduleBooking(ctx.db, ctx.active.businessId, a.bookingId, { startsAt: a.startsAt, staffId: a.staffId, actor: 'ai', callId: ctx.active.call.id, now: ctx.now });
    await recordAction(ctx.db, ctx.active.call.id, { kind: 'rescheduled', bookingId: b.id });
    return { ok: true, say: `Moved to ${spokenTime(b.startsAt)}.` };
  },

  async cancel_booking(ctx, a) {
    await assertOwnBooking(ctx, a.bookingId, a.name);
    const b = await cancelBooking(ctx.db, ctx.active.businessId, a.bookingId, { actor: 'ai', callId: ctx.active.call.id, now: ctx.now });
    await recordAction(ctx.db, ctx.active.call.id, { kind: 'cancelled', bookingId: b.id });
    return { ok: true, say: 'The booking is cancelled.' };
  },

  async take_message(ctx, a) { return inbox(ctx, 'message', a.name, a.message, {}, 'message', 'I have passed your message on.'); },
  async request_callback(ctx, a) {
    return inbox(ctx, 'callback', a.name, a.reason, a.bestTime ? { bestTime: a.bestTime } : {}, 'callback', 'I have asked them to call you back.');
  },
  async record_lead(ctx, a) { return inbox(ctx, 'lead', a.name, a.summary, a.answers ?? {}, 'lead', 'I have passed your details on.'); },
};

async function inbox(ctx: ActionContext, kind: 'message' | 'lead' | 'callback', name: string | undefined, body: string,
  data: Record<string, string>, action: 'message' | 'lead' | 'callback', say: string): Promise<ActionResult> {
  const clientId = await clientForInbox(ctx, name);
  if (clientId) await linkCaller(ctx, clientId);
  const [item] = await ctx.db.insert(inboxItems).values({
    businessId: ctx.active.businessId, callId: ctx.active.call.id, clientId, kind, body, data: name ? { ...data, name } : data,
  }).returning();
  await recordAction(ctx.db, ctx.active.call.id, { kind: action, inboxItemId: item.id });
  return { ok: true, say };
}

/** Runs one tool call. Never throws: every failure becomes an error the agent can say something sensible about. */
export async function runAction(ctx: ActionContext, name: string, rawArgs: unknown): Promise<ActionResult> {
  if (!(TOOL_NAMES as readonly string[]).includes(name)) return { ok: false, error: `Unknown tool ${name}.` };
  const tool = name as ToolName;
  const parsed = SCHEMAS[tool].safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return { ok: false, error: `Invalid arguments: ${i ? `${i.path.join('.') || 'input'} ${i.message}` : 'unreadable'}.` };
  }
  try {
    return await (HANDLERS[tool] as (c: ActionContext, a: unknown) => Promise<ActionResult>)(ctx, parsed.data);
  } catch (e) {
    if (e instanceof SlotTakenError) return { ok: false, error: 'That time has just been taken. Use find_times again and offer other times.' };
    if (e instanceof RuleError) return { ok: false, error: RULE_MESSAGES[e.code] };
    if (e instanceof NotFoundError) return { ok: false, error: 'I could not find that.' };
    if (e instanceof InvalidPhoneError) return { ok: false, error: 'I need a valid UK phone number.' };
    if (e instanceof MissingAnswersError) return { ok: false, error: e.message };
    console.error(`voice action ${tool} failed`, e);
    try { await recordAction(ctx.db, ctx.active.call.id, { kind: 'error', tool }); } catch { /* best effort */ }
    return { ok: false, error: SOMETHING_WRONG };
  }
}
