'use client';
import { useActionState, useId, useState } from 'react';
import { sameName } from '@/core/privacy/names';
import type { FormState } from '@/lib/settings-actions';

type Props = {
  action: (typed: string) => Promise<FormState>;
  /** What has to be typed before the button works. */
  expected: string; label: string; button: string;
  children: React.ReactNode;
};

/** Something that cannot be undone: the button stays off until the right words are typed. */
export function ConfirmDelete({ action, expected, label, button, children }: Props) {
  const [typed, setTyped] = useState('');
  const [state, run, pending] = useActionState(async () => action(typed), null);
  const id = useId();
  return (
    <details>
      <summary>{button}</summary>
      <form action={run} className="stack" style={{ marginTop: 10 }}>
        <p style={{ margin: 0 }}>{children}</p>
        <label htmlFor={id}>{label}</label>
        <input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        <div className="row">
          <button type="submit" className="danger confirm" disabled={pending || !sameName(typed, expected)}>{pending ? 'Please wait…' : button}</button>
          {state && !state.ok && <span role="status" className="error">{state.message}</span>}
        </div>
      </form>
    </details>
  );
}
