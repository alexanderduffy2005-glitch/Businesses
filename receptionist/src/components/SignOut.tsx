import Link from 'next/link';
import { signOut } from '@/auth';

export function SignOut() {
  return (
    <>
      <Link href="/account/security">Security</Link>
      <form action={async () => { 'use server'; await signOut({ redirectTo: '/login' }); }}>
        <button type="submit">Sign out</button>
      </form>
    </>
  );
}
