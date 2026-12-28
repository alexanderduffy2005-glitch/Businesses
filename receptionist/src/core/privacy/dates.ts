import { addDays, localDate } from '../time';

/** How long a closed business's data is kept, so its owner can download it. */
export const KEEP_DAYS = 30;

/** The UK date on which a closed business's data is removed: the day after the last day to download it. */
export const deletedOn = (closedAt: Date): string => addDays(localDate(closedAt), KEEP_DAYS + 1);
