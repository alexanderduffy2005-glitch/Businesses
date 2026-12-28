import { TZDate } from '@date-fns/tz';
import { TIMEZONE } from './availability';

/** "2027-01-04" + minutes after local midnight → the absolute instant in UK time. */
export function localDateTime(date: string, minutes = 0): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(new TZDate(y, m - 1, d, Math.floor(minutes / 60), minutes % 60, TIMEZONE).getTime());
}

/** The UK calendar date ("YYYY-MM-DD") of an instant. */
export function localDate(at: Date): string {
  const z = new TZDate(at.getTime(), TIMEZONE);
  return `${z.getFullYear()}-${String(z.getMonth() + 1).padStart(2, '0')}-${String(z.getDate()).padStart(2, '0')}`;
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** A calendar date that exists, written YYYY-MM-DD. */
export const isRealDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, ...opts });
export const formatTime = (d: Date) => fmt({ hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
export const formatDay = (d: Date) => fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(d);
export const formatShortDate = (d: Date) => fmt({ day: 'numeric', month: 'short' }).format(d);
export const formatDateTime = (d: Date) => `${formatDay(d)} ${formatTime(d)}`;
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const hm = (t: string) => t.slice(0, 5);
/** "Tuesday 5 January at 10:00" in UK time, for the phone agent and job sheets. */
export const spokenTime = (d: Date) => {
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, weekday: 'long', day: 'numeric', month: 'long' }).format(d).replace(',', '');
  return `${day} at ${formatTime(d)}`;
};
