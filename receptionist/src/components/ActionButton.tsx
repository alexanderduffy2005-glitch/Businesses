'use client';
import { useActionState } from 'react';
import type { FormState } from '@/lib/settings-actions';

/** A button that runs a server action, asks first if told to, and shows how it went. */
export function ActionButton({ action, children, confirm, className }: { action: () => Promise<FormState>; children: React.ReactNode; confirm?: string; className?: string }) {
  const [state, run, pending] = useActionState(async () => action(), null);
  return (
    <form action={run} className="row" onSubmit={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}>
      <button type="submit" className={className} disabled={pending}>{children}</button>
      {state && <span role="status" className={state.ok ? 'muted' : 'error'}>{state.message}</span>}
    </form>
  );
}
