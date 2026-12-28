import { getDb } from '@/db';
import { clientDownload } from '@/core/privacy/export';
import { getStore } from '@/core/stores';
import { apiUser } from '@/lib/session';

/** The most seconds the host lets this run. */
export const maxDuration = 300;

/** One client's data as a zip, for its owner and the founder; everyone else gets a 404. */
export async function GET(_req: Request, { params }: { params: Promise<{ clientId: string }> }) {
  return clientDownload(await getDb(), getStore(), await apiUser(), (await params).clientId, new Date());
}
