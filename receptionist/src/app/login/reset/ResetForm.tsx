'use client';
import { useActionState } from 'react';
import Link from 'next/link';
import { resetPasswordAction } from './actions';

export function ResetForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(resetPasswordAction.bind(null, token), null);
  return (
    <form action={action}>
      <h1>Choose a new password</h1>
      {state?.done
        ? <p role="status" style={{ margin: 0 }}>{state.message}</p>
        : <>
          <label>New password<input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
          {state && <p className="error" role="alert">{state.message}</p>}
          <button className="primary" type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save password'}</button>
          <Link href="/login/forgot">Ask for a new link</Link>
        </>}
      <Link href="/login">Sign in</Link>
    </form>
  );
}
