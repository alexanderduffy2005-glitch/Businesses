/** Billing dates are UK calendar dates, "YYYY-MM-DD". A range's end is the day after its last. */
import { addDays } from '../time';

/** The same day n months on, or the last day of a shorter month. Always count from the first date, so the 31st comes back. */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

const say = (date: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(new Date(`${date}T00:00:00Z`));

/** "31 January". */
export const formatDate = (date: string): string => say(date, { day: 'numeric', month: 'long' });

/** The last day a range covers: "31 January" for one ending 2027-02-01. */
export const lastDay = (endsOn: string): string => formatDate(addDays(endsOn, -1));

/** "1–31 January", "15 January–14 February", with the years when they differ. */
export function dateRange(startsOn: string, endsOn: string): string {
  const last = addDays(endsOn, -1);
  if (last <= startsOn) return formatDate(startsOn);
  if (startsOn.slice(0, 7) === last.slice(0, 7)) return `${Number(startsOn.slice(8))}–${formatDate(last)}`;
  if (startsOn.slice(0, 4) === last.slice(0, 4)) return `${formatDate(startsOn)}–${formatDate(last)}`;
  const long = { day: 'numeric', month: 'long', year: 'numeric' } as const;
  return `${say(startsOn, long)}–${say(last, long)}`;
}
