import { getDb } from '@/db';
import { health } from '@/core/health';

export const dynamic = 'force-dynamic';

/** Public, for the uptime checker. It says only whether all is well; the reasons are on the System page. */
export async function GET() {
  let ok = false;
  try { ({ ok } = await health(await getDb(), new Date())); } catch (e) { console.error('health: could not check', e); }
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } });
}
