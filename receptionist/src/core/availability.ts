import { TZDate } from '@date-fns/tz';

export const TIMEZONE = 'Europe/London' as const;
const STEP_MINUTES = 15;
const MIN = 60_000;

export type Interval = { start: Date; end: Date };
export type AvailabilityInput = {
  now: Date;
  timezone: typeof TIMEZONE;
  minNoticeMinutes: number;
  maxDaysAhead: number;
  openingHours: { weekday: number; opens: string; closes: string }[];
  staff: { id: string; serviceIds: string[]; hours: { weekday: number; starts: string; ends: string }[] }[];
  closures: { staffId: string | null; start: Date; end: Date }[];
  /** Existing bookings; `end` already includes that booking's buffer. */
  busy: { staffId: string; start: Date; end: Date }[];
  service: { id: string; durationMinutes: number; bufferMinutes: number };
};
export type SlotQuery = { from: Date; to: Date; staffId?: string; limit?: number };
export type Slot = { staffId: string; start: Date; end: Date };

/** Minutes after midnight for "09:00" or "09:00:00". */
export function parseClock(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

/** Monday = 0 … Sunday = 6. */
export function localWeekday(d: TZDate): number {
  return (d.getDay() + 6) % 7;
}

/** Midnight (local) of the calendar day containing `d`, as a TZDate. */
export function localMidnight(d: Date, timezone: string = TIMEZONE): TZDate {
  const z = new TZDate(d.getTime(), timezone);
  return new TZDate(z.getFullYear(), z.getMonth(), z.getDate(), 0, 0, timezone);
}

/** Absolute instant of `minutes` after local midnight on the day of `day`. Correct across clock changes. */
export function atLocalMinutes(day: TZDate, minutes: number, timezone: string = TIMEZONE): Date {
  return new TZDate(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minutes / 60), minutes % 60, timezone);
}

function addLocalDays(day: TZDate, n: number, timezone: string): TZDate {
  return new TZDate(day.getFullYear(), day.getMonth(), day.getDate() + n, 0, 0, timezone);
}

function intersect(a: [number, number][], b: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [s1, e1] of a) for (const [s2, e2] of b) {
    const s = Math.max(s1, s2), e = Math.min(e1, e2);
    if (s < e) out.push([s, e]);
  }
  return out;
}

const overlaps = (s: number, e: number, i: { start: Date; end: Date }) => s < i.end.getTime() && i.start.getTime() < e;

/**
 * Free start times for one service. A slot needs [start, start + duration + buffer) inside both the
 * business's opening hours and the staff member's hours that day, clear of closures and existing bookings,
 * at least `minNoticeMinutes` from now and before the end of the booking window. Starts sit on a
 * 15-minute local grid. Without `staffId`, each start time appears once (first free staff member).
 */
export function getAvailableSlots(input: AvailabilityInput, q: SlotQuery): Slot[] {
  const tz = input.timezone;
  const length = (input.service.durationMinutes + input.service.bufferMinutes) * MIN;
  const earliest = input.now.getTime() + input.minNoticeMinutes * MIN;
  const latest = addLocalDays(localMidnight(input.now, tz), input.maxDaysAhead, tz).getTime();
  const staffList = input.staff.filter((s) => s.serviceIds.includes(input.service.id) && (!q.staffId || s.id === q.staffId));
  const from = Math.max(q.from.getTime(), earliest);
  const to = Math.min(q.to.getTime(), latest);
  const out: Slot[] = [];
  if (from >= to || staffList.length === 0) return out;

  for (let day = localMidnight(new Date(from), tz); day.getTime() < to; day = addLocalDays(day, 1, tz)) {
    const wd = localWeekday(day);
    const open = input.openingHours.filter((h) => h.weekday === wd).map((h) => [parseClock(h.opens), parseClock(h.closes)] as [number, number]);
    const daySlots = new Map<number, Slot>();
    for (const st of staffList) {
      const shift = st.hours.filter((h) => h.weekday === wd).map((h) => [parseClock(h.starts), parseClock(h.ends)] as [number, number]);
      for (const [ws, we] of intersect(open, shift)) {
        const first = Math.ceil(ws / STEP_MINUTES) * STEP_MINUTES;
        for (let m = first; m < we; m += STEP_MINUTES) {
          const start = atLocalMinutes(day, m, tz).getTime();
          const end = start + length;
          if (end > atLocalMinutes(day, we, tz).getTime()) break;
          if (start < from || start >= to || daySlots.has(start)) continue;
          if (input.closures.some((c) => (c.staffId === null || c.staffId === st.id) && overlaps(start, end, c))) continue;
          if (input.busy.some((b) => b.staffId === st.id && overlaps(start, end, b))) continue;
          daySlots.set(start, { staffId: st.id, start: new Date(start), end: new Date(start + input.service.durationMinutes * MIN) });
        }
      }
    }
    out.push(...[...daySlots.values()].sort((a, b) => a.start.getTime() - b.start.getTime()));
    if (q.limit && out.length >= q.limit) return out.slice(0, q.limit);
  }
  return out;
}
