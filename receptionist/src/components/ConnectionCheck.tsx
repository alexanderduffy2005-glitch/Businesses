'use client';
import { useActionState } from 'react';
import { checkConnectionsAction, type Checked } from '@/lib/system-actions';

/** Asks every service whether it works, and lists the answers. */
export function ConnectionCheck() {
  const [checked, run, pending] = useActionState<Checked>(() => checkConnectionsAction(), null);
  return (
    <form action={run} className="stack">
      <div className="row"><button type="submit" disabled={pending}>{pending ? 'Checking…' : 'Check connections'}</button></div>
      <div role="status">
        {checked && <ul className="messages">
          {checked.map((c) => <li key={c.name}><span>{c.name}: <strong className={c.ok ? undefined : 'error'}>{c.ok ? 'OK' : 'Not working'}</strong></span><span className="note">{c.detail}</span></li>)}
        </ul>}
      </div>
    </form>
  );
}
