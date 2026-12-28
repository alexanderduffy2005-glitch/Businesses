import { getDb } from '@/db';
import { logAccess } from '@/core/privacy/access-log';
import { getStore } from '@/core/stores';
import { recordingFor } from '@/core/voice/recordings';
import { apiUser } from '@/lib/session';

const LINK_SECONDS = 60;
const notFound = () => new Response('Not found', { status: 404 });

/** Plays a call recording to owners of that business and the founder, by a link that soon stops working; everyone else gets a 404. */
export async function GET(_req: Request, { params }: { params: Promise<{ callId: string }> }) {
  const user = await apiUser();
  if (!user) return notFound();
  const { callId } = await params;
  const db = await getDb();
  const recording = await recordingFor(db, user, callId);
  if (!recording) return notFound();
  const store = getStore();
  const link = await store.link(recording.key, LINK_SECONDS);
  const bytes = link ? null : await store.get(recording.key);
  if (!link && !bytes) return notFound();
  await logAccess(db, user, recording.businessId, 'recording.played', callId, new Date());
  const headers = { 'Cache-Control': 'private, no-store' };
  return link
    ? new Response(null, { status: 302, headers: { ...headers, Location: link } })
    : new Response(bytes as unknown as BodyInit, { headers: { ...headers, 'Content-Type': 'audio/mpeg' } });
}
