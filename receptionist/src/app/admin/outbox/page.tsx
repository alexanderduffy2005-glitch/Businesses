import { asc } from 'drizzle-orm';
import { requireFounder } from '@/lib/session';
import { businesses, type Callback } from '@/db/schema';
import { STATUSES, messageLabel, newestMessages } from '@/core/notify/view';
import { mode } from '@/core/env';
import { displayPhone } from '@/core/phone';
import { formatDateTime } from '@/core/time';

const rang = (c: Callback) => {
  const who = displayPhone(c.phone);
  if (c.status === 'done') return `${c.provider === 'test' ? 'Would have rung' : 'Rang'} ${who} at ${formatDateTime(c.startedAt ?? c.dueAt)}`;
  if (c.status === 'queued' || c.status === 'dialling') return `Will ring ${who} at ${formatDateTime(c.dueAt)}`;
  return `Did not ring ${who}: ${c.reason ?? 'no reason given'}`;
};

/** Whether anything here can have reached a real person. */
function sending(): string {
  try {
    return mode(process.env, 'MESSAGING_MODE') === 'live' ? 'Real sending is on.' : 'Real sending is off, so nothing new here reaches a real person.';
  } catch (e) { return `Nothing is being sent: ${e instanceof Error ? e.message : 'the settings are wrong'}.`; }
}

export default async function OutboxPage({ searchParams }: { searchParams: Promise<{ business?: string }> }) {
  const { db } = await requireFounder();
  const { business } = await searchParams;
  const list = await db.select({ id: businesses.id, name: businesses.name }).from(businesses).orderBy(asc(businesses.name));
  const { messages, callbacks } = await newestMessages(db, { businessId: business || undefined });
  return (
    <div className="stack" style={{ maxWidth: 800 }}>
      <h1>Messages</h1>
      <p style={{ margin: 0 }}>{sending()} The newest 100 of each are shown.</p>
      <form className="row">
        <label>Business
          <select id="outbox-business" name="business" defaultValue={business ?? ''}>
            <option value="">All businesses</option>
            {list.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <button type="submit">Show</button>
      </form>
      <section className="stack" aria-label="Call-backs">
        <h2>Call-backs</h2>
        {callbacks.length === 0 && <p className="muted" style={{ margin: 0 }}>No call-backs yet.</p>}
        <ul className="messages">
          {callbacks.map((c) => <li key={c.id}><span>{rang(c)}</span><span className="note">{c.businessName}</span></li>)}
        </ul>
      </section>
      <section className="stack" aria-label="Texts and emails">
        <h2>Texts and emails</h2>
        {messages.length === 0 && <p className="muted" style={{ margin: 0 }}>No messages yet.</p>}
        {messages.map((m) => (
          <article key={m.id} className="card stack" style={{ gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>{messageLabel(m)}</strong>
              <span className="tag">{STATUSES[m.status]}{m.status === 'sent' && m.provider === 'test' && ' (pretend)'}</span>
            </div>
            <span className="note">
              {m.businessName} · {m.to ? `to ${displayPhone(m.to)}` : 'no address used'} · {m.sentAt ? '' : 'due '}{formatDateTime(m.sentAt ?? m.dueAt)}{m.error && ` · ${m.error}`}
            </span>
            {m.subject && <span><strong>Subject:</strong> {m.subject}</span>}
            {m.html
              ? <iframe sandbox="" srcDoc={m.html} title={m.subject ?? 'Email'} style={{ width: '100%', height: 320, border: '1px solid var(--line)', borderRadius: 8, background: '#fff' }} />
              : m.text && <p className="message-text">{m.text}</p>}
          </article>
        ))}
      </section>
    </div>
  );
}
