import { and, eq, gte, lt, or, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { calls } from '@/db/schema';
import { localDateTime } from '../time';

/** Two UK dates; the end is the day after the last. */
export type Span = { startsOn: string; endsOn: string };

/** Calls that started within the dates, UK time. */
export const startedIn = (businessId: string, p: Span) =>
  and(eq(calls.businessId, businessId), gte(calls.startedAt, localDateTime(p.startsOn)), lt(calls.startedAt, localDateTime(p.endsOn)));

/** Seconds of answered calls, plus call-backs somebody picked up. */
export async function usedSeconds(db: Db, businessId: string, p: Span): Promise<number> {
  const [r] = await db.select({ n: sql<string>`coalesce(sum(${calls.durationSeconds}), 0)` }).from(calls)
    .where(and(startedIn(businessId, p), or(eq(calls.direction, 'inbound'), sql`${calls.outcome} is distinct from 'no_answer'`)));
  return Number(r.n);
}

/** Rounded up, once for the whole month. */
export const toMinutes = (seconds: number): number => Math.ceil(seconds / 60);
