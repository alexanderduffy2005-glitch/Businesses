'use server';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/db';
import { ValidationError } from '@/core/setup';
import { confirmTwoStep, startTwoStep, stopTwoStep } from '@/core/two-step';
import { getAccount } from '@/lib/session';
import type { FormState } from '@/lib/settings-actions';

export type SetUp = { error?: string; secret?: string; qr?: string; codes?: string[] } | null;

const said = (e: unknown): string => { if (e instanceof ValidationError) return e.message; throw e; };

export async function startAction(): Promise<SetUp> {
  const u = await getAccount();
  try {
    const { secret, qrSvg } = await startTwoStep(await getDb(), u.id);
    return { secret, qr: `data:image/svg+xml;base64,${Buffer.from(qrSvg).toString('base64')}` };
  } catch (e) { return { error: said(e) }; }
}

export async function confirmAction(before: SetUp, form: FormData): Promise<SetUp> {
  const u = await getAccount();
  try {
    return { codes: await confirmTwoStep(await getDb(), u.id, String(form.get('code') ?? ''), new Date()) };
  } catch (e) { return { ...before, error: said(e) }; }
}

export async function stopAction(_: FormState, form: FormData): Promise<FormState> {
  const u = await getAccount();
  try {
    await stopTwoStep(await getDb(), u.id, String(form.get('code') ?? ''), new Date());
  } catch (e) { return { ok: false, message: said(e) }; }
  revalidatePath('/account/security');
  return { ok: true, message: 'Two-step sign-in is off' };
}
