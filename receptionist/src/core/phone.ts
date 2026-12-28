import { parsePhoneNumberFromString } from 'libphonenumber-js';

/** UK-first phone normalisation to E.164 ("+447700900123"); null when not a valid number. */
export function normaliseUkPhone(input: string): string | null {
  const p = parsePhoneNumberFromString(input.trim().replace(/^00/, '+'), 'GB');
  return p && p.isPossible() ? p.number : null;
}

/** Can this number get a text? UK mobiles only (070 and pager numbers are not mobiles; 07624 is the Isle of Man). */
export const isUkMobile = (e164: string): boolean => /^\+447(?:[1-57-9]\d{8}|624\d{6})$/.test(e164);

/** "+441632960001" as people write it: "01632 960001". Anything else is left alone. */
export const displayPhone = (e164: string): string =>
  (/^\+44\d+$/.test(e164) && parsePhoneNumberFromString(e164)?.formatNational()) || e164;
