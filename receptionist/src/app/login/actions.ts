'use server';
import { AuthError } from 'next-auth';
import { signIn } from '@/auth';

export async function loginAction(_: string | null, form: FormData): Promise<string | null> {
  try {
    await signIn('credentials', { email: form.get('email'), password: form.get('password'), redirectTo: '/' });
    return null;
  } catch (e) {
    if (e instanceof AuthError) {
      if ((e as AuthError & { code?: string }).code === 'too_many_attempts') return 'Too many attempts. Try again in 15 minutes.';
      return 'Email or password is wrong';
    }
    throw e; // includes the redirect after a successful sign-in
  }
}
