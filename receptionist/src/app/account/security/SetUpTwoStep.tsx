'use client';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { confirmAction, startAction, type SetUp } from './actions';

export function SetUpTwoStep() {
  const [state, act, pending] = useActionState(
    (before: SetUp, form: FormData) => (before?.secret ? confirmAction(before, form) : startAction()), null as SetUp);
  const [saved, setSaved] = useState(false);
  if (state?.codes) {
    return (
      <div className="stack">
        <p role="status" style={{ margin: 0 }}><strong>Two-step sign-in is on.</strong> These are your backup codes. Each works once, if you don&apos;t have your phone.</p>
        <ul className="codes" aria-label="Backup codes">{state.codes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
        <p style={{ margin: 0 }}>Print them or write them down, and keep them somewhere safe. <strong>They won&apos;t be shown again.</strong></p>
        <label className="row" style={{ display: 'flex' }}><input id="codes-saved" type="checkbox" style={{ width: 'auto' }} checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I have saved them</label>
        {saved && <div><Link className="btn primary" href="/">Carry on</Link></div>}
      </div>
    );
  }
  return (
    <form action={act} className="stack">
      {state?.secret ? <>
        <p style={{ margin: 0 }}>Open the app and scan this. Then type the six numbers it shows.</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- made on the spot, nothing to optimise */}
        <img src={state.qr} alt="Code to scan with your phone app" width={200} height={200} />
        <p className="note" style={{ margin: 0 }}>Can&apos;t scan it? Type this key into the app: <code data-testid="secret">{state.secret}</code></p>
        <label>Code from the app<input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" required /></label>
      </> : <p style={{ margin: 0 }}>You need a free app on your phone that makes sign-in codes, such as Google Authenticator or Microsoft Authenticator.</p>}
      {state?.error && <p className="error" role="alert" style={{ margin: 0 }}>{state.error}</p>}
      <div><button className="primary" type="submit" disabled={pending}>{state?.secret ? 'Turn on' : 'Set up'}</button></div>
    </form>
  );
}
