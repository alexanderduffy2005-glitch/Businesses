/** Closing a business: everything stops today, the owner has 30 days to download it all, and then it is removed. */
import { and, count, eq, gt, isNotNull, isNull, lt } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { bookings, businesses, callbacks, calls } from '@/db/schema';
import type { SessionUser } from '../access';
import type { Payments } from '../billing/payments';
import { endPlan } from '../billing/plans';
import { NotFoundError } from '../errors';
import { insertMessage } from '../notify/queue';
import { each } from '../run';
import { ValidationError, founderOnly } from '../setup';
import { addDays, localDate, localDateTime } from '../time';
import { recordingKey, type RecordingStore } from '../voice/recordings';
import { KEEP_DAYS, deletedOn } from './dates';
import { noteDeletion } from './deletion-list';
import { sameName } from './names';

export { deletedOn };

async function business(db: Db, id: string) {
  const [b] = /^[0-9a-f-]{36}$/i.test(id) ? await db.select().from(businesses).where(eq(businesses.id, id)) : [];
  if (!b) throw new NotFoundError();
  return b;
}

/** How many clients would turn up for a booking after the business has closed. */
export async function upcomingBookings(db: Db, businessId: string, now: Date): Promise<number> {
  const [{ n }] = await db.select({ n: count() }).from(bookings).where(and(eq(bookings.businessId, businessId), eq(bookings.status, 'booked'), gt(bookings.startsAt, now)));
  return Number(n);
}

/** Closes a business. Its name must be typed first. Safe to run again if it stops part way. */
export async function closeBusiness(db: Db, payments: Payments, actor: SessionUser, businessId: string, typedName: string, now: Date): Promise<void> {
  founderOnly(actor);
  const b = await business(db, businessId);
  if (!sameName(typedName, b.name)) throw new ValidationError("Type the business's name to confirm");
  await endPlan(db, payments, actor, businessId, now, 'now');
  await db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const closed = await tx.update(businesses).set({ closedAt: now }).where(and(eq(businesses.id, businessId), isNull(businesses.closedAt))).returning({ id: businesses.id });
    if (!closed.length) return;
    await tx.update(callbacks).set({ status: 'cancelled', reason: 'The business has closed' }).where(and(eq(callbacks.businessId, businessId), eq(callbacks.status, 'queued')));
    const key = `closing:${businessId}:${now.getTime()}`;
    await insertMessage(tx, { businessId, key, groupKey: key, audience: 'owner', channel: 'email', kind: 'owner.closing', dueAt: now, data: { closedAt: now.toISOString() } });
  });
}

/** Undoes closing while the data is still there. The plan stays ended, so a new one is needed. */
export async function reopenBusiness(db: Db, actor: SessionUser, businessId: string): Promise<void> {
  founderOnly(actor);
  await business(db, businessId);
  await db.update(businesses).set({ closedAt: null }).where(eq(businesses.id, businessId));
}

/** Removes a closed business and all it holds. Its invoices stay, as tax rules require, with only its name on them. */
export async function removeBusiness(db: Db, store: RecordingStore, businessId: string): Promise<void> {
  // Recordings first: if one cannot be removed, its call is still here to find it by the next night.
  const rows = await db.select({ id: calls.id }).from(calls).where(eq(calls.businessId, businessId));
  for (const { id } of rows) await store.delete(recordingKey(id));
  await db.transaction(async (tx) => {
    const [b] = await tx.select({ id: businesses.id }).from(businesses).where(and(eq(businesses.id, businessId), isNotNull(businesses.closedAt))).for('update');
    if (!b) return;
    await tx.delete(bookings).where(eq(bookings.businessId, businessId)); // they hold on to their service and staff member
    await tx.delete(businesses).where(eq(businesses.id, businessId));
  });
}

/** Removes every business that closed more than 30 days ago. */
export async function removeClosed(db: Db, store: RecordingStore, now: Date): Promise<number> {
  const before = localDateTime(addDays(localDate(now), -KEEP_DAYS));
  const rows = await db.select({ id: businesses.id }).from(businesses).where(lt(businesses.closedAt, before));
  let n = 0;
  await each('removing business', rows, async ({ id }) => {
    await noteDeletion(store, { at: now.toISOString(), businessId: id, callIds: [], wholeBusiness: true });
    await removeBusiness(db, store, id);
    n++;
  });
  return n;
}
