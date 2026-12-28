import { need, type Env } from './env';

/** What releasing does before building. Only the real app's release may touch the real database. */
export function releaseSteps(env: Env): { migrate: boolean } {
  if (env.VERCEL_ENV !== 'production') return { migrate: false };
  need(env, 'MIGRATION_DATABASE_URL');
  return { migrate: true };
}
