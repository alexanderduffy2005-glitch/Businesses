'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ForbiddenError, NotFoundError } from '@/core/errors';
import { eraseCaller, eraseClient } from '@/core/privacy/erase';
import { ValidationError } from '@/core/setup';
import { LocalRecordingStore, recordingsDir } from '@/core/voice/recordings';
import { requireBusiness } from '@/lib/session';
import type { FormState } from '@/lib/settings-actions';

/** Deletes, then goes to the list: the page it was on no longer has anything to show. */
async function erase(slug: string, list: string, run: (b: Awaited<ReturnType<typeof requireBusiness>>, store: LocalRecordingStore) => Promise<void>): Promise<FormState> {
  const b = await requireBusiness(slug);
  try {
    await run(b, new LocalRecordingStore(recordingsDir()));
  } catch (e) {
    if (e instanceof ValidationError) return { ok: false, message: e.message };
    if (e instanceof ForbiddenError) return { ok: false, message: "You don't have permission to do this." };
    if (!(e instanceof NotFoundError)) {
      console.error('deleting stopped part way', e);
      return { ok: false, message: 'Not everything was deleted. Please try again.' };
    }
  }
  revalidatePath(`/b/${slug}`, 'layout');
  redirect(`/b/${slug}/${list}`);
}

export async function deleteClientAction(slug: string, clientId: string, typed: string): Promise<FormState> {
  return erase(slug, 'clients', ({ db, user, business }, store) => eraseClient(db, store, user, business.id, clientId, typed, new Date()));
}

export async function deleteCallerAction(slug: string, callId: string, typed: string): Promise<FormState> {
  return erase(slug, 'calls', ({ db, user, business }, store) => eraseCaller(db, store, user, business.id, callId, typed, new Date()));
}
