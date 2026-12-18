import { parsePhoneNumberFromString } from 'libphonenumber-js';

/** UK-first phone normalisation to E.164 ("+447700900123"); null when not a valid number. */
export function normaliseUkPhone(input: string): string | null {
  const p = parsePhoneNumberFromString(input.trim().replace(/^00/, '+'), 'GB');
  return p && p.isPossible() ? p.number : null;
}
