import { connections } from './connections';
import { need, type Env } from './env';

/** What releasing does before building. Only the real app's release may touch the real database. */
export function releaseSteps(env: Env): { migrate: boolean } {
  if (env.VERCEL_ENV !== 'production') return { migrate: false };
  // A wrong setting stops the release here, instead of stopping calls, sign-ins or messages once it is out.
  for (const k of ['MIGRATION_DATABASE_URL', 'DATABASE_URL', 'PUBLIC_BASE_URL', 'AUTH_SECRET', 'CRON_SECRET', 'VAPI_WEBHOOK_SECRET', 'DEFAULT_VOICE_ID']) need(env, k);
  const wrong = connections(env).find((c) => c.state === 'Set up wrongly');
  if (wrong) throw new Error(`${wrong.name}: ${wrong.detail}`);
  return { migrate: true };
}
