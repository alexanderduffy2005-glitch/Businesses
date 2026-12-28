import { getDb } from '@/db';
import { businessDownload } from '@/core/privacy/export';
import { LocalRecordingStore, recordingsDir } from '@/core/voice/recordings';
import { apiUser } from '@/lib/session';

/** All of a business's data as a zip, for its owner and the founder; everyone else gets a 404. */
export async function GET(_req: Request, { params }: { params: Promise<{ businessId: string }> }) {
  return businessDownload(await getDb(), new LocalRecordingStore(recordingsDir()), await apiUser(), (await params).businessId, new Date());
}
