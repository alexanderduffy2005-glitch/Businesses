'use client';
import { useActionState, useState } from 'react';
import Link from 'next/link';
import { loginAction } from './actions';

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(loginAction, null);
  // Kept here because the form empties itself after each try, and a code is asked for only on the second.
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  return (
    <form action={action}>
      <h1>Sign in</h1>
      <input type="hidden" name="next" value={next} />
      <label>Email<input id="email" name="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label>Password<input id="password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {state?.needCode && <label>Code from your phone app, or a backup code<input id="code" name="code" autoComplete="one-time-code" required autoFocus /></label>}
      {state?.message && <p className="error" role="alert">{state.message}</p>}
      <button className="primary" type="submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</button>
      <Link href="/login/forgot">Forgotten your password?</Link>
    </form>
  );
}
