'use client';
import { useActionState } from 'react';
import { loginAction } from './actions';

export function LoginForm({ next }: { next: string }) {
  const [error, action, pending] = useActionState(loginAction, null);
  return (
    <form action={action}>
      <h1>Sign in</h1>
      <input type="hidden" name="next" value={next} />
      <label>Email<input id="email" name="email" type="email" autoComplete="email" required /></label>
      <label>Password<input id="password" name="password" type="password" autoComplete="current-password" required /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" type="submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}
