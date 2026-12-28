/** Reading the server's settings. Errors name the setting, never its value. */
export type Env = Record<string, string | undefined>;

export function need(env: Env, name: string): string {
  const v = env[name]?.trim();
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

/** "test" unless it says "live". Anything else is a mistake, and nothing real happens by mistake. */
export function mode(env: Env, name: 'MESSAGING_MODE' | 'PAYMENTS_MODE'): 'test' | 'live' {
  const v = env[name] || 'test';
  if (v !== 'test' && v !== 'live') throw new Error(`${name} must be test or live`);
  return v;
}
