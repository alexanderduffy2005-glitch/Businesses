'use client';
import { useActionState } from 'react';
import Link from 'next/link';
import { askResetAction } from '../reset/actions';

export function ForgotForm() {
  const [state, action, pending] = useActionState(askResetAction, null);
  return (
    <form action={action}>
      <h1>Forgotten password</h1>
      {state?.asked
        ? <p role="status" style={{ margin: 0 }}>If that address has a login, we&apos;ve sent it a link. It works for an hour. Check your junk folder too.</p>
        : <>
          <label>Email<input id="email" name="email" type="email" autoComplete="email" required /></label>
          <button className="primary" type="submit" disabled={pending}>{pending ? 'Sending…' : 'Email me a link'}</button>
        </>}
      <Link href="/login">Back to sign in</Link>
    </form>
  );
}
