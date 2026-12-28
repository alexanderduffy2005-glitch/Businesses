const FLAG = '--i-know-this-is-not-production';

/** The seed creates logins with published passwords, so it only runs on this computer. */
export function assertSeedAllowed(url: string | undefined, args: string[]): void {
  const here = url?.startsWith('pglite:') || (URL.canParse(url ?? '') && ['localhost', '127.0.0.1'].includes(new URL(url!).hostname) && args.includes(FLAG));
  if (here) return;
  throw new Error(`Refusing to seed: the sample logins have public passwords. Use a pglite: database, or pass ${FLAG} for a throwaway Postgres on this computer.`);
}
