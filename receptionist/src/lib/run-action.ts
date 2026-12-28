import { revalidatePath } from 'next/cache';
import { ForbiddenError, NotFoundError } from '@/core/errors';
import { ValidationError } from '@/core/setup';

/** What a form shows after it has been sent. */
export type FormState = { ok: boolean; message: string } | null;

/** Runs a change for a form, refreshes the screens, and puts anything that went wrong into words. */
export async function run(fn: () => Promise<unknown>, done = 'Saved'): Promise<FormState> {
  try {
    await fn();
    revalidatePath('/', 'layout');
    return { ok: true, message: done };
  } catch (e) {
    if (e instanceof ValidationError) return { ok: false, message: e.message };
    if (e instanceof ForbiddenError) return { ok: false, message: e.message === 'Not allowed' ? "You don't have permission to change this." : e.message };
    if (e instanceof NotFoundError) return { ok: false, message: 'That item no longer exists.' };
    const msg = e instanceof Error ? e.message : '';
    if (/unique|duplicate/i.test(msg)) return { ok: false, message: 'That already exists.' };
    throw e;
  }
}
