import { getDb } from '@/db';
import { logAccess } from '@/core/privacy/access-log';
import { LocalRecordingStore, recordingFor, recordingsDir } from '@/core/voice/recordings';
import { apiUser } from '@/lib/session';

/** Streams a call recording to owners of that business and the founder; everyone else gets a 404. */
export async function GET(_req: Request, { params }: { params: Promise<{ callId: string }> }) {
  const user = await apiUser();
  if (!user) return new Response('Not found', { status: 404 });
  const { callId } = await params;
  const db = await getDb();
  const recording = await recordingFor(db, user, callId, new LocalRecordingStore(recordingsDir()));
  if (!recording) return new Response('Not found', { status: 404 });
  await logAccess(db, user, recording.businessId, 'recording.played', callId, new Date());
  return new Response(recording.bytes as unknown as BodyInit, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, no-store' } });
}
