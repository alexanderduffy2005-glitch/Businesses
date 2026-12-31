import { and, eq, inArray, like, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import type { Db } from '@/db/client';
import {
  businesses, services, staff, staffServices, staffHours, openingHours, closures, users, type Business, type Faq,
} from '@/db/schema';
import { can, resolveBusinessId, type SessionUser, type Role } from './access';
import { ForbiddenError, NotFoundError } from './errors';
import { TEXT_SENDER } from './notify/text-sender';
import { isUkMobile, normaliseUkPhone } from './phone';
import { isRealDate } from './time';

export class ValidationError extends Error {
  constructor(message: string) { super(message); this.name = 'ValidationError'; }
}

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00');
const weekday = z.number().int().min(0).max(6);
const range = <T extends z.ZodRawShape>(shape: T, a: string, b: string) =>
  z.object(shape).refine((r) => (r as Record<string, string>)[a] < (r as Record<string, string>)[b], 'Each time must close after it opens');

/** A UK mobile in +44 form; blank means none. */
const mobile = z.string().trim().nullable().transform((v, ctx) => {
  if (!v) return null;
  const n = normaliseUkPhone(v);
  if (n && isUkMobile(n)) return n;
  ctx.addIssue({ code: 'custom', message: 'Enter a UK mobile number, starting 07' });
  return z.NEVER;
});
export const email = z.string().trim().toLowerCase().max(200).nullable().transform((v) => v || null)
  .pipe(z.string().email('Enter a valid email').nullable());

/** "2027-01-04"; blank means not done yet. */
export const day = z.string().trim().nullable().transform((v) => v || null).refine((v) => v === null || isRealDate(v), 'Enter a real date');

export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new ValidationError(r.error.issues[0]?.message ?? 'Invalid input');
  return r.data;
}

/** Checks the actor may change this business's settings. */
export function guard(actor: SessionUser, businessId: string) {
  resolveBusinessId(actor, businessId);
  if (!can(actor, 'editSettings')) throw new ForbiddenError();
}

export function founderOnly(actor: SessionUser) {
  if (!can(actor, 'manageBusinesses')) throw new ForbiddenError();
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'business';
}

export async function createBusiness(db: Db, actor: SessionUser, input: { name: string }): Promise<Business> {
  founderOnly(actor);
  const name = parse(z.string().trim().min(1, 'Name is required').max(120), input.name);
  const base = slugify(name);
  const taken = new Set((await db.select({ slug: businesses.slug }).from(businesses)
    .where(or(eq(businesses.slug, base), like(businesses.slug, `${base}-%`)))).map((r) => r.slug));
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  const [b] = await db.insert(businesses).values({ name, slug }).returning();
  return b;
}

const businessPatch = z.object({
  name: z.string().trim().min(1).max(120),
  phoneNumber: z.string().trim().nullable(),
  usualNumber: z.string().trim().nullable(),
  textSender: z.string().trim().regex(TEXT_SENDER, 'The name shown on texts must be 3 to 11 letters or numbers, with at least one letter').nullable(),
  minNoticeMinutes: z.number().int().min(0).max(60 * 24 * 14),
  cancelNoticeMinutes: z.number().int().min(0).max(60 * 24 * 14),
  maxDaysAhead: z.number().int().min(1).max(365),
  requiresAddress: z.boolean(),
  agentName: z.string().trim().min(1).max(40),
  greeting: z.string().trim().max(400).nullable(),
  voiceId: z.string().trim().max(100).nullable(),
  callerQuestions: z.array(z.object({
    id: z.string().min(1).max(64),
    label: z.string().trim().min(1, 'Each question needs a short label').max(40),
    question: z.string().trim().min(1, 'Each question needs wording').max(200),
    required: z.boolean(),
    serviceIds: z.array(z.string().uuid()).nullable(),
  })).max(20),
  notificationPrefs: z.object({ sms: z.boolean(), email: z.boolean(), weeklyReport: z.boolean() }),
  notifyMobile: mobile,
  notifyEmail: email,
  callBackHangUps: z.boolean(),
  privateMessages: z.boolean(),
  recordingDays: z.number().int().min(30, 'Keep recordings for 30 to 365 days').max(365, 'Keep recordings for 30 to 365 days'),
  privacyContact: z.string().trim().max(200).nullable().transform((v) => v || null),
  handlesHealth: z.boolean(),
  agreementSignedOn: day,
  privacyLinkedOn: day,
  dpiaDoneOn: day,
  callerIdCheckedOn: day,
}).partial();
export type BusinessPatch = z.infer<typeof businessPatch>;
const OWNER_FIELDS = new Set(['notificationPrefs', 'notifyMobile', 'notifyEmail', 'callBackHangUps', 'recordingDays', 'privacyContact']);

export async function updateBusiness(db: Db, actor: SessionUser, businessId: string, input: BusinessPatch): Promise<Business> {
  guard(actor, businessId);
  const patch = parse(businessPatch, input);
  if (actor.role !== 'founder' && Object.keys(patch).some((k) => !OWNER_FIELDS.has(k))) throw new ForbiddenError();
  if (patch.phoneNumber) {
    const phone = normaliseUkPhone(patch.phoneNumber);
    if (!phone) throw new ValidationError('Phone number is not a valid UK number');
    const [taken] = await db.select({ id: businesses.id }).from(businesses)
      .where(and(eq(businesses.phoneNumber, phone), ne(businesses.id, businessId)));
    if (taken) throw new ValidationError('That number is already used by another business');
    patch.phoneNumber = phone;
  }
  if (patch.usualNumber) {
    patch.usualNumber = normaliseUkPhone(patch.usualNumber);
    if (!patch.usualNumber) throw new ValidationError('Their usual number is not a valid UK number');
  }
  const wanted = [...new Set((patch.callerQuestions ?? []).flatMap((q) => q.serviceIds ?? []))];
  if (wanted.length) {
    const mine = await db.select({ id: services.id }).from(services)
      .where(and(eq(services.businessId, businessId), inArray(services.id, wanted)));
    if (mine.length !== wanted.length) throw new ValidationError('A question names a service this business does not have');
  }
  const [b] = await db.update(businesses).set(patch).where(eq(businesses.id, businessId)).returning();
  if (!b) throw new NotFoundError();
  return b;
}

/** Stops or restarts the phone line. Nothing else is affected: not the plan, the calendar or the reminders. */
export async function setPhonePaused(db: Db, actor: SessionUser, businessId: string, paused: boolean, now: Date): Promise<void> {
  founderOnly(actor);
  const [b] = await db.update(businesses).set({ phonePausedAt: paused ? sql`coalesce(${businesses.phonePausedAt}, ${now.toISOString()}::timestamptz)` : null })
    .where(eq(businesses.id, businessId)).returning({ id: businesses.id });
  if (!b) throw new NotFoundError();
}

const serviceInput = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, 'Name is required').max(120),
  durationMinutes: z.number().int().min(5).max(12 * 60),
  bufferMinutes: z.number().int().min(0).max(240),
  priceText: z.string().trim().max(60),
  locked: z.boolean().optional(),
  active: z.boolean().optional(),
});
export type ServiceInput = z.infer<typeof serviceInput>;

export async function upsertService(db: Db, actor: SessionUser, businessId: string, input: ServiceInput) {
  guard(actor, businessId);
  const s = parse(serviceInput, input);
  const founder = can(actor, 'editLockedService');
  if (!founder && s.locked !== undefined) throw new ForbiddenError();
  const { id, ...values } = s;
  if (id) {
    const [current] = await db.select().from(services).where(and(eq(services.id, id), eq(services.businessId, businessId)));
    if (!current) throw new NotFoundError();
    if (current.locked && !founder) throw new ForbiddenError('Locked by your account manager');
    const [row] = await db.update(services).set(values).where(eq(services.id, id)).returning();
    return row;
  }
  const [row] = await db.insert(services).values({ ...values, businessId }).returning();
  return row;
}

const hoursRow = range({ weekday, starts: clock, ends: clock }, 'starts', 'ends');
const staffInput = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, 'Name is required').max(80),
  active: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  serviceIds: z.array(z.string().uuid()),
  hours: z.array(hoursRow),
  mobile: mobile.optional(),
  email: email.optional(),
  sendJobSheets: z.boolean().optional(),
});
export type StaffInput = z.infer<typeof staffInput>;

export async function upsertStaff(db: Db, actor: SessionUser, businessId: string, input: StaffInput) {
  guard(actor, businessId);
  const s = parse(staffInput, input);
  return db.transaction(async (tx) => {
    const own = s.serviceIds.length
      ? await tx.select({ id: services.id }).from(services).where(eq(services.businessId, businessId))
      : [];
    const serviceIds = s.serviceIds.filter((id) => own.some((o) => o.id === id));
    // Contact details left out of the form stay as they were.
    const contact = { mobile: s.mobile, email: s.email, sendJobSheets: s.sendJobSheets };
    let row;
    if (s.id) {
      [row] = await tx.update(staff).set({ name: s.name, active: s.active ?? true, sortOrder: s.sortOrder ?? 0, ...contact })
        .where(and(eq(staff.id, s.id), eq(staff.businessId, businessId))).returning();
      if (!row) throw new NotFoundError();
    } else {
      [row] = await tx.insert(staff).values({ businessId, name: s.name, active: s.active ?? true, sortOrder: s.sortOrder ?? 0, ...contact }).returning();
    }
    if (row.sendJobSheets && !row.mobile && !row.email) throw new ValidationError('Add a mobile or email so job sheets can be sent');
    await tx.delete(staffServices).where(eq(staffServices.staffId, row.id));
    if (serviceIds.length) await tx.insert(staffServices).values(serviceIds.map((serviceId) => ({ staffId: row.id, serviceId })));
    await tx.delete(staffHours).where(eq(staffHours.staffId, row.id));
    if (s.hours.length) await tx.insert(staffHours).values(s.hours.map((h) => ({ ...h, staffId: row.id })));
    return row;
  });
}

const openingRow = range({ weekday, opens: clock, closes: clock }, 'opens', 'closes');
export async function setOpeningHours(db: Db, actor: SessionUser, businessId: string, rows: { weekday: number; opens: string; closes: string }[]) {
  guard(actor, businessId);
  const valid = parse(z.array(openingRow), rows);
  await db.transaction(async (tx) => {
    await tx.delete(openingHours).where(eq(openingHours.businessId, businessId));
    if (valid.length) await tx.insert(openingHours).values(valid.map((r) => ({ ...r, businessId })));
  });
}

export async function addClosure(db: Db, actor: SessionUser, businessId: string, c: { staffId: string | null; startsAt: Date; endsAt: Date; reason?: string }) {
  guard(actor, businessId);
  if (!(c.startsAt < c.endsAt)) throw new ValidationError('A closure must end after it starts');
  if (c.staffId) {
    const [member] = await db.select({ id: staff.id }).from(staff).where(and(eq(staff.id, c.staffId), eq(staff.businessId, businessId)));
    if (!member) throw new NotFoundError();
  }
  const [row] = await db.insert(closures).values({ businessId, staffId: c.staffId, startsAt: c.startsAt, endsAt: c.endsAt, reason: c.reason?.trim() ?? '' }).returning();
  return row;
}

export async function removeClosure(db: Db, actor: SessionUser, businessId: string, closureId: string) {
  guard(actor, businessId);
  await db.delete(closures).where(and(eq(closures.id, closureId), eq(closures.businessId, businessId)));
}

export async function setFaqs(db: Db, actor: SessionUser, businessId: string, faqs: Faq[]) {
  guard(actor, businessId);
  const valid = parse(z.array(z.object({ question: z.string().trim().min(1), answer: z.string().trim().min(1) })).max(100), faqs);
  await db.update(businesses).set({ faqs: valid }).where(eq(businesses.id, businessId));
}

export async function createUser(
  db: Db, actor: SessionUser,
  input: { email: string; name: string; role: Role; businessId: string | null; password: string },
) {
  founderOnly(actor);
  const u = parse(z.object({
    email: z.string().trim().toLowerCase().email('Enter a valid email'),
    name: z.string().trim().min(1, 'Name is required'),
    role: z.enum(['founder', 'owner', 'staff']),
    businessId: z.string().uuid().nullable(),
    password: z.string().min(8, 'Password must be at least 8 characters'),
  }).refine((x) => (x.role === 'founder') === (x.businessId === null), 'Owners and staff need a business'), input);
  const [row] = await db.insert(users).values({
    email: u.email, name: u.name, role: u.role, businessId: u.businessId, passwordHash: await bcrypt.hash(u.password, 10),
  }).returning({ id: users.id, email: users.email, name: users.name, role: users.role, businessId: users.businessId });
  return row;
}

const loginOf = (businessId: string, userId: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new NotFoundError();
  return and(eq(users.id, userId), eq(users.businessId, businessId)); // never the founder's: it belongs to no business
};

/** Removes a login. Whoever is using it is signed out at once. */
export async function removeUser(db: Db, actor: SessionUser, businessId: string, userId: string): Promise<void> {
  founderOnly(actor);
  const done = await db.delete(users).where(loginOf(businessId, userId)).returning({ id: users.id });
  if (!done.length) throw new NotFoundError();
}

/** Changes what a login may do. They have to sign in again. */
export async function setUserRole(db: Db, actor: SessionUser, businessId: string, userId: string, role: 'owner' | 'staff'): Promise<void> {
  founderOnly(actor);
  const done = await db.update(users).set({ role, sessionVersion: sql`${users.sessionVersion} + 1` }).where(loginOf(businessId, userId)).returning({ id: users.id });
  if (!done.length) throw new NotFoundError();
}
