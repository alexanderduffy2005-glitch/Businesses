'use server';
import { headers } from 'next/headers';
import { after } from 'next/server';
import { getDb } from '@/db';
import { getSenders } from '@/core/notify/senders';
import { askReset, resetPassword } from '@/core/password-reset';
import { ValidationError } from '@/core/setup';
import { requestIp } from '@/lib/request-ip';

export type AskState = { asked: true } | null;
export type ResetState = { done: boolean; message: string } | null;

/** Always answers the same, and does the work afterwards, so nobody can find out who has a login. */
export async function askResetAction(_: AskState, form: FormData): Promise<AskState> {
  const address = String(form.get('email') ?? ''), ip = requestIp(await headers());
  after(async () => {
    try {
      // Never the address the visitor's browser gives: a forged one would send the link somewhere else.
      const baseUrl = process.env.PUBLIC_BASE_URL || 'http://localhost:3000';
      await askReset(await getDb(), getSenders().email, { address, ip, baseUrl }, new Date());
    } catch (e) { console.error('a password email could not be sent', e); }
  });
  return { asked: true };
}

export async function resetPasswordAction(token: string, _: ResetState, form: FormData): Promise<ResetState> {
  try {
    const r = await resetPassword(await getDb(), token, String(form.get('password') ?? ''), new Date());
    return r === 'done' ? { done: true, message: 'Your password is changed. You can sign in with it now.' }
      : { done: false, message: 'This link has run out or been used. Ask for a new one.' };
  } catch (e) {
    if (e instanceof ValidationError) return { done: false, message: e.message };
    throw e;
  }
}
