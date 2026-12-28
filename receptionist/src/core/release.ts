import { mode, need, type Env } from './env';
import { getSenders } from './notify/senders';
import { getStore } from './stores';

/** What releasing does before building. Only the real app's release may touch the real database. */
export function releaseSteps(env: Env): { migrate: boolean } {
  if (env.VERCEL_ENV !== 'production') return { migrate: false };
  need(env, 'MIGRATION_DATABASE_URL');
  // A wrong setting stops the release here, instead of stopping every message once it is out.
  need(env, 'PUBLIC_BASE_URL');
  getStore(env);
  getSenders(env);
  if (mode(env, 'PAYMENTS_MODE') === 'live') throw new Error('Live payments are not available yet');
  return { migrate: true };
}
