import Link from 'next/link';
import { ActionForm } from '@/components/ActionForm';
import { ConnectionCheck } from '@/components/ConnectionCheck';
import { connections } from '@/core/connections';
import { findProblems, health, lastRun } from '@/core/health';
import { listApproved } from '@/core/stage';
import { formatDateTime } from '@/core/time';
import { requireFounder } from '@/lib/session';
import { sendTestAction } from '@/lib/system-actions';

export const dynamic = 'force-dynamic';

export default async function SystemPage() {
  const { db } = await requireFounder();
  const now = new Date();
  const [{ ok }, ran, problems, people] = await Promise.all([health(db, now), lastRun(db), findProblems(db, now), listApproved(db)]);
  return (
    <div className="stack" style={{ maxWidth: 800 }}>
      <h1>System</h1>
      <section className="card stack" aria-label="Problems">
        <h2>{ok && problems.length === 0 ? 'All is well' : 'Needs a look'}</h2>
        {!ok && <p className="error" style={{ margin: 0 }}>The job that runs every minute has stopped, so messages and reminders are not going out.</p>}
        {problems.length > 0 && <ul style={{ margin: 0 }}>{problems.map((p) => <li key={p.key}>{p.text}</li>)}</ul>}
        <p className="muted" style={{ margin: 0 }}>{ran ? `The every-minute job last ran at ${formatDateTime(ran)}.` : 'The every-minute job has never run.'}</p>
      </section>
      <section className="card stack" aria-label="Real or pretend">
        <h2>Real or pretend</h2>
        <table>
          <tbody>{connections(process.env).map((c) => (
            <tr key={c.name}><th scope="row">{c.name}</th><td><span className={c.state === 'Real' ? 'tag ai' : 'tag'}>{c.state}</span></td><td>{c.detail}</td></tr>
          ))}</tbody>
        </table>
        <ConnectionCheck />
      </section>
      <section className="card stack" aria-label="Test message">
        <h2>Send a test text and email</h2>
        {people.length === 0 ? <p style={{ margin: 0 }}>Add someone to the <Link href="/admin/approved">approved list</Link> first.</p> : (
          <ActionForm action={sendTestAction} submitLabel="Send test">
            <label>To<select id="test-to" name="to">{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          </ActionForm>
        )}
      </section>
    </div>
  );
}
