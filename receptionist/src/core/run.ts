/** Runs over rows one at a time. One that fails is logged and left for next time, so it can never hold up the rest. */
export async function each<T extends { id: string }>(what: string, rows: T[], run: (row: T) => Promise<unknown>): Promise<void> {
  for (const row of rows) {
    try { await run(row); } catch (e) { console.error(`${what} ${row.id} failed`, e); }
  }
}

/** The time, or a clock to read it from. Long runs need the clock: rules such as "not after 9pm" must hold for the last row too. */
export type Now = Date | (() => Date);
export const read = (now: Now): Date => (typeof now === 'function' ? now() : now);

/** The first n characters, never cutting an emoji in half: the database refuses half of one. */
export const cut = (s: string, n: number): string => (s.length <= n ? s : s.slice(0, n).replace(/[\uD800-\uDBFF]$/, ''));
