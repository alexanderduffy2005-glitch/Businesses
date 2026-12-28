import type { MessageView } from '@/core/notify/view';
import { formatDateTime } from '@/core/time';

/** The texts and emails about a booking, and what became of them. */
export function Messages({ messages }: { messages: MessageView[] }) {
  if (!messages.length) return null;
  return (
    <section className="stack" aria-label="Messages" style={{ gap: 8 }}>
      <h3 style={{ margin: 0 }}>Messages</h3>
      <ul className="messages">
        {messages.map((m) => (
          <li key={m.id}>
            {m.text ? (
              <details><summary>{m.label}</summary><p className="message-text">{m.text}</p></details>
            ) : <span>{m.label}</span>}
            <span className={`note${m.status === 'Not delivered' || m.status === 'May not have arrived' ? ' problem' : ''}`}>
              {m.status}, {m.status === 'Waiting' ? 'due ' : ''}{formatDateTime(m.at)}{m.reason && ` (${m.reason})`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
