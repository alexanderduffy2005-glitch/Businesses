import { auth } from '@/auth';
import { getDb } from '@/db';
import type { SessionUser } from '@/core/access';
import { logAccess } from '@/core/privacy/access-log';
import { LocalRecordingStore, recordingFor, recordingsDir } from '@/core/voice/recordings';

/** Streams a call recording to owners of that business and the founder; everyone else gets a 404. */
export async function GET(_req: Request, { params }: { params: Promise<{ callId: string }> }) {
  const session = await auth();
  const u = session?.user as SessionUser | undefined;
  if (!u?.id || !u.role) return new Response('Not found', { status: 404 });
  const { callId } = await params;
  const user: SessionUser = { id: u.id, role: u.role, businessId: u.businessId ?? null };
  const db = await getDb();
  const recording = await recordingFor(db, user, callId, new LocalRecordingStore(recordingsDir()));
  if (!recording) return new Response('Not found', { status: 404 });
  await logAccess(db, user, recording.businessId, 'recording.played', callId, new Date());
  return new Response(recording.bytes as unknown as BodyInit, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, no-store' } });
}
