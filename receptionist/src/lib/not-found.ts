import { notFound } from 'next/navigation';
import { NotFoundError } from '@/core/errors';

/** Run core code and turn NotFoundError into the page's 404. */
export async function orNotFound<T>(p: Promise<T>): Promise<T> {
  try { return await p; } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; }
}
