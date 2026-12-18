'use server';
import { revalidatePath } from 'next/cache';
import { requireBusiness } from '@/lib/session';
import { markInboxDone } from '@/core/inbox';

export async function setInboxDoneAction(slug: string, id: string, done: boolean): Promise<void> {
  const { db, business } = await requireBusiness(slug);
  await markInboxDone(db, business.id, id, done);
  revalidatePath(`/b/${slug}/inbox`);
}
