const FLAG = '--i-know-this-is-not-production';

/** The seed creates logins with published passwords, so it only runs on the built-in local database by default. */
export function assertSeedAllowed(url: string | undefined, args: string[]): void {
  if (url?.startsWith('pglite:') || args.includes(FLAG)) return;
  throw new Error(`Refusing to seed: the sample logins have public passwords. Use a pglite: database, or pass ${FLAG} for a throwaway Postgres.`);
}
