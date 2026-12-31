/** When a business as a whole is open. */
import { TZDate } from '@date-fns/tz';
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { closures, openingHours } from '@/db/schema';
import { TIMEZONE } from './availability';
import { addDays, hm, localDate, localDateTime } from './time';

export type OpeningInput = {
  hours: { weekday: number; opens: string; closes: string }[]; // 0 = Monday
  closures: { startsAt: Date; endsAt: Date }[]; // whole-business closures only
};

export async function loadOpening(db: Db, businessId: string): Promise<OpeningInput> {
  const hours = await db.select().from(openingHours).where(eq(openingHours.businessId, businessId)).orderBy(openingHours.weekday, openingHours.opens);
  const closed = await db.select({ startsAt: closures.startsAt, endsAt: closures.endsAt }).from(closures)
    .where(and(eq(closures.businessId, businessId), isNull(closures.staffId)));
  return { hours: hours.map((h) => ({ weekday: h.weekday, opens: hm(h.opens), closes: hm(h.closes) })), closures: closed };
}

const minutes = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

/** The open stretches of one UK calendar day, earliest first, ignoring closures. */
function stretches(o: OpeningInput, date: string): { from: Date; to: Date }[] {
  const weekday = (new TZDate(localDateTime(date, 12 * 60).getTime(), TIMEZONE).getDay() + 6) % 7;
  return o.hours.filter((h) => h.weekday === weekday)
    .map((h) => ({ from: localDateTime(date, minutes(h.opens)), to: localDateTime(date, minutes(h.closes)) }))
    .sort((a, b) => a.from.getTime() - b.from.getTime());
}

const closureAt = (o: OpeningInput, at: Date) => o.closures.find((c) => c.startsAt <= at && at < c.endsAt);

export function isOpenAt(o: OpeningInput, at: Date): boolean {
  return !closureAt(o, at) && stretches(o, localDate(at)).some((s) => s.from <= at && at < s.to);
}

/** The first open moment from `from` (which may be `from` itself) up to and including `latest`, or null. */
export function nextOpenTime(o: OpeningInput, from: Date, latest: Date): Date | null {
  for (let date = localDate(from); localDateTime(date) <= latest; date = addDays(date, 1)) {
    for (const s of stretches(o, date)) {
      let t = s.from > from ? s.from : from;
      for (let c = closureAt(o, t); c && t < s.to; c = closureAt(o, t)) t = c.endsAt;
      if (t < s.to && t <= latest) return t;
    }
  }
  return null;
}
