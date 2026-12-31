'use server';
import { AuthError } from 'next-auth';
import { signIn } from '@/auth';
import { safeNext } from '@/lib/safe-next';

export type LoginState = { message: string | null; needCode: boolean } | null;

const SAYS: Record<string, LoginState> = {
  'too-many': { message: 'Too many attempts. Try again in 15 minutes.', needCode: false },
  'code-needed': { message: null, needCode: true },
  'code-wrong': { message: "That code isn't right. Use the newest one, or a backup code you haven't used.", needCode: true },
};

export async function loginAction(_: LoginState, form: FormData): Promise<LoginState> {
  try {
    await signIn('credentials', { email: form.get('email'), password: form.get('password'), code: form.get('code') ?? '', redirectTo: safeNext(form.get('next')) });
    return null;
  } catch (e) {
    if (e instanceof AuthError) return SAYS[(e as AuthError & { code?: string }).code ?? ''] ?? { message: 'Email or password is wrong', needCode: false };
    throw e; // includes the redirect after a successful sign-in
  }
}
