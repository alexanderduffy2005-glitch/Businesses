'use client';
import { useActionState, useEffect, useRef } from 'react';
import type { FormState } from '@/lib/settings-actions';

type Props = {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  submitLabel?: string;
  resetOnSuccess?: boolean;
  className?: string;
  children: React.ReactNode;
};

/** A form posting to a server action, showing "Saved" or the error under the button. */
export function ActionForm({ action, submitLabel = 'Save', resetOnSuccess, className = 'stack', children }: Props) {
  const [state, formAction, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok && resetOnSuccess) ref.current?.reset(); }, [state, resetOnSuccess]);
  return (
    <form ref={ref} action={formAction} className={className}>
      {children}
      <div className="row">
        <button className="primary" type="submit" disabled={pending}>{pending ? 'Saving…' : submitLabel}</button>
        {state && <span role="status" className={state.ok ? 'muted' : 'error'}>{state.message}</span>}
      </div>
    </form>
  );
}
