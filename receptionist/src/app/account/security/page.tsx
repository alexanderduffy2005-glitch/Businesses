import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { ActionForm } from '@/components/ActionForm';
import { formatDateTime } from '@/core/time';
import { getDb } from '@/db';
import { users } from '@/db/schema';
import { getAccount } from '@/lib/session';
import { SetUpTwoStep } from './SetUpTwoStep';
import { stopAction } from './actions';

export default async function SecurityPage() {
  const account = await getAccount();
  const [u] = await (await getDb()).select({ email: users.email, on: users.twoStepOnAt, codes: users.backupCodes }).from(users).where(eq(users.id, account.id));
  const left = u.codes.length;
  return (
    <main className="main stack" style={{ maxWidth: 640, margin: '0 auto' }}>
      {!account.mustSetUpTwoStep && <Link href="/">← Back</Link>}
      <h1>Security</h1>
      <section className="card stack">
        <h2>Two-step sign-in</h2>
        <p style={{ margin: 0 }}>As well as your password, you type a code from your phone. Someone who learns your password still can&apos;t get in.</p>
        {account.mustSetUpTwoStep && <p style={{ margin: 0 }}><strong>Your login opens every business, so this has to be set up before you can go on.</strong></p>}
        {u.on ? <>
          <p style={{ margin: 0 }}>On since {formatDateTime(u.on)}. {left} backup code{left === 1 ? '' : 's'} left.</p>
          <h3>{account.role === 'founder' ? 'Move to a new phone, or get new backup codes' : 'Turn it off'}</h3>
          <ActionForm action={stopAction} submitLabel={account.role === 'founder' ? 'Set it up again' : 'Turn off'}>
            <label>Code from your phone app, or a backup code<input id="stop-code" name="code" autoComplete="one-time-code" required /></label>
          </ActionForm>
        </> : <SetUpTwoStep />}
      </section>
    </main>
  );
}
