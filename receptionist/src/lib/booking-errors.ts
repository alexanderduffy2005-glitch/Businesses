import { SlotTakenError, RuleError, NotFoundError } from '@/core/errors';

/** Owner-facing wording for booking failures; null for unexpected errors. */
export function bookingErrorMessage(e: unknown): string | null {
  if (e instanceof SlotTakenError) return 'That time has just been taken. Pick another.';
  if (e instanceof RuleError) {
    if (e.code === 'outside_hours') return "That's outside opening hours or the staff member's shift.";
    if (e.code === 'staff_cannot_do_service') return "That staff member doesn't do this service.";
    return 'That time breaks a booking rule.';
  }
  if (e instanceof NotFoundError) return 'That booking no longer exists.';
  return null;
}
