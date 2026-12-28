/** When messages may go out. All rules are UK time. */
import { addDays, localDate, localDateTime } from '../time';

const HOUR = 3600_000;
const QUIET_FROM = 21, QUIET_TO = 7;
/** Reminders go out between these hours, the day before. Later than that is too late in the evening to be useful. */
export const REMINDER_STARTS = 10, REMINDER_ENDS = 20;

/** Minutes to wait after each failed send; after the last, the message has failed. */
export const RETRY_MINUTES = [1, 5, 15, 40];

/** An hour of a UK calendar day ("2027-07-05", 8 → 07:00Z). */
export const atUk = (date: string, hour: number): Date => localDateTime(date, hour * 60);

/** What decides whether an owner or staff text may go at night; kept with the message for when it is tried again. */
export type Hold = { urgent?: boolean; startsAt?: string };

/** Owner and staff texts wait from 9pm to 7am, unless the call was urgent or the booking is within 12 hours. */
export function textDueAt(now: Date, o: { urgent?: boolean; startsAt?: Date | null }): Date {
  if (o.urgent || (o.startsAt && o.startsAt.getTime() - now.getTime() < 12 * HOUR)) return now;
  const today = localDate(now);
  if (now < atUk(today, QUIET_TO)) return atUk(today, QUIET_TO);
  return now >= atUk(today, QUIET_FROM) ? atUk(addDays(today, 1), QUIET_TO) : now;
}
