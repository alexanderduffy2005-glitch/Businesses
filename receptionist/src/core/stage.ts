/** Practice and live. A practice business can only ring, be rung by and write to people on the approved list. */
import { asc, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { approvedContacts, businesses, type Business } from '@/db/schema';
import type { SessionUser } from './access';
import { getCompany } from './billing/company';
import { NotFoundError } from './errors';
import { normaliseUkPhone } from './phone';
import { ValidationError, email, founderOnly, parse } from './setup';

export const PRACTICE_REASON = 'Practice: not sent';

type Staged = Pick<Business, 'stage'>;
export type Approved = typeof approvedContacts.$inferSelect;

export const listApproved = (db: Db): Promise<Approved[]> => db.select().from(approvedContacts).orderBy(asc(approvedContacts.name), asc(approvedContacts.id));

export async function addApproved(db: Db, actor: SessionUser, input: { name: string; mobile: string; email: string }): Promise<void> {
  founderOnly(actor);
  const name = input.name.trim().slice(0, 120), typed = input.mobile.trim();
  const mobile = typed ? normaliseUkPhone(typed) : null, address = parse(email, input.email);
  if (!name) throw new ValidationError('Add their name');
  if (typed && !mobile) throw new ValidationError('That is not a valid UK number');
  if (!mobile && !address) throw new ValidationError('Add a phone number or an email address');
  const added = await db.insert(approvedContacts).values({ name, mobile, email: address }).onConflictDoNothing().returning();
  if (!added.length) throw new ValidationError('That number or email is already on the list');
}

export async function removeApproved(db: Db, actor: SessionUser, id: string): Promise<void> {
  founderOnly(actor);
  await db.delete(approvedContacts).where(eq(approvedContacts.id, id));
}

/** Whether this business may contact, or be rung by, this number or email address. */
export async function mayReach(db: Db, business: Staged, to: string): Promise<boolean> {
  if (business.stage === 'live') return true;
  const phone = to.includes('@') ? null : normaliseUkPhone(to);
  if (!phone && !to.includes('@')) return false;
  const [found] = await db.select({ id: approvedContacts.id }).from(approvedContacts)
    .where(phone ? eq(approvedContacts.mobile, phone) : eq(approvedContacts.email, to.trim().toLowerCase())).limit(1);
  return !!found;
}

export async function setStage(db: Db, actor: SessionUser, businessId: string, stage: Business['stage']): Promise<void> {
  founderOnly(actor);
  const done = await db.update(businesses).set({ stage }).where(eq(businesses.id, businessId)).returning({ id: businesses.id });
  if (!done.length) throw new NotFoundError();
}

/** Ringing people who hung up: always in practice; for real only once a solicitor has agreed to it. */
export async function callBacksAllowed(db: Db, business: Staged): Promise<boolean> {
  return business.stage === 'practice' || !!(await getCompany(db)).callBacksAgreedOn;
}
