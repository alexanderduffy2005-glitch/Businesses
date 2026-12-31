/** Money is always whole pence. */

const pounds = (p: number, digits: number) => (p / 100).toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** 9900 → "£99", 10950 → "£109.50". */
export const formatPence = (p: number): string => `£${pounds(p, p % 100 ? 2 : 0)}`;

/** The price of one extra minute: "25p", or "£1.20" from a pound up. */
export const perMinute = (p: number): string => (p < 100 ? `${p}p` : formatPence(p));

/** "£1,250.50" → 125050, or null when it is not an amount of money. */
export function parsePounds(s: string): number | null {
  const m = /^£?\s*(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(s.trim());
  return m ? Number(m[1].replace(/,/g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

/** "25p" → 25. */
export function parsePence(s: string): number | null {
  const m = /^(\d+)\s*p?$/i.exec(s.trim());
  return m ? Number(m[1]) : null;
}

export const VAT_RATE = 0.2;
export const vatOn = (net: number, registered: boolean): number => (registered ? Math.round(net * VAT_RATE) : 0);

/** "£99 a month · 300 minutes included · 25p per extra minute". */
export function planLine(p: { monthlyPence: number; includedMinutes: number; extraPence: number }, vat: boolean): string {
  const plus = vat ? ' + VAT' : '';
  return `${formatPence(p.monthlyPence)}${plus} a month · ${p.includedMinutes.toLocaleString('en-GB')} minutes included · ${perMinute(p.extraPence)}${plus} per extra minute`;
}
