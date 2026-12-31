import { eq, inArray, asc } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { businesses, services, staff, staffServices, staffHours, openingHours, closures, users } from '@/db/schema';
import { NotFoundError } from './errors';
import { hm } from './time';

export async function getSettings(db: Db, businessId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(businessId)) throw new NotFoundError();
  const [business] = await db.select().from(businesses).where(eq(businesses.id, businessId));
  if (!business) throw new NotFoundError();
  const staffRows = await db.select().from(staff).where(eq(staff.businessId, businessId)).orderBy(asc(staff.sortOrder), asc(staff.name));
  const ids = staffRows.map((s) => s.id);
  const links = ids.length ? await db.select().from(staffServices).where(inArray(staffServices.staffId, ids)) : [];
  const hours = ids.length ? await db.select().from(staffHours).where(inArray(staffHours.staffId, ids)).orderBy(asc(staffHours.weekday)) : [];
  const open = await db.select().from(openingHours).where(eq(openingHours.businessId, businessId)).orderBy(asc(openingHours.weekday), asc(openingHours.opens));
  return {
    business,
    services: await db.select().from(services).where(eq(services.businessId, businessId)).orderBy(asc(services.name)),
    staff: staffRows.map((s) => ({
      ...s,
      serviceIds: links.filter((l) => l.staffId === s.id).map((l) => l.serviceId),
      hours: hours.filter((h) => h.staffId === s.id).map((h) => ({ weekday: h.weekday, starts: hm(h.starts), ends: hm(h.ends) })),
    })),
    openingHours: open.map((h) => ({ weekday: h.weekday, opens: hm(h.opens), closes: hm(h.closes) })),
    closures: await db.select().from(closures).where(eq(closures.businessId, businessId)).orderBy(asc(closures.startsAt)),
    users: await db.select({ id: users.id, name: users.name, email: users.email, role: users.role, twoStepOnAt: users.twoStepOnAt }).from(users).where(eq(users.businessId, businessId)),
  };
}
export type Settings = Awaited<ReturnType<typeof getSettings>>;
