import { auth } from '@/auth';
import { getDb } from '@/db';
import type { SessionUser } from '@/core/access';
import { LocalRecordingStore, recordingFor, recordingsDir } from '@/core/voice/recordings';

/** Streams a call recording to owners of that business and the founder; everyone else gets a 404. */
export async function GET(_req: Request, { params }: { params: Promise<{ callId: string }> }) {
  const session = await auth();
  const u = session?.user as SessionUser | undefined;
  if (!u?.id || !u.role) return new Response('Not found', { status: 404 });
  const { callId } = await params;
  const user: SessionUser = { id: u.id, role: u.role, businessId: u.businessId ?? null };
  const bytes = await recordingFor(await getDb(), user, callId, new LocalRecordingStore(recordingsDir()));
  if (!bytes) return new Response('Not found', { status: 404 });
  return new Response(bytes as unknown as BodyInit, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, no-store' } });
}
