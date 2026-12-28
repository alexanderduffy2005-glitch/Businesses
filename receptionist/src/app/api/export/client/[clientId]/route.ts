import { getDb } from '@/db';
import { clientDownload } from '@/core/privacy/export';
import { LocalRecordingStore, recordingsDir } from '@/core/voice/recordings';
import { apiUser } from '@/lib/session';

/** One client's data as a zip, for its owner and the founder; everyone else gets a 404. */
export async function GET(_req: Request, { params }: { params: Promise<{ clientId: string }> }) {
  return clientDownload(await getDb(), new LocalRecordingStore(recordingsDir()), await apiUser(), (await params).clientId, new Date());
}
