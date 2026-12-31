import type { JobSheet as Sheet } from '@/db/schema';

type Status = 'none' | 'pending' | 'done' | 'failed';

/** What the owner needs to do about a call: who, what, where, when, and what we promised the caller. */
export function JobSheet({ sheet, status }: { sheet: Sheet | null; status: Status }) {
  if (!sheet) {
    if (status === 'pending') return <p className="note" style={{ margin: 0 }}>Summary being written…</p>;
    if (status === 'failed') return <p className="note" style={{ margin: 0 }}>Summary not available</p>;
    return null;
  }
  return (
    <section className="stack job-sheet" aria-label="Job sheet">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h3 style={{ margin: 0 }}>{sheet.headline}</h3>
        {sheet.urgency !== 'normal' && <span className={`badge ${sheet.urgency}`}>{sheet.urgency === 'urgent' ? 'Urgent' : 'Soon'}</span>}
      </div>
      {sheet.wants && <Part title="What they want"><p style={{ margin: 0 }}>{sheet.wants}</p></Part>}
      {sheet.todo.length > 0 && (
        <Part title="To do">
          <ul className="checklist">{sheet.todo.map((t, i) => <li key={i}>{t}</li>)}</ul>
        </Part>
      )}
      {sheet.where && <Part title="Where"><p style={{ margin: 0 }}>{sheet.where}</p></Part>}
      {sheet.when && <Part title="When"><p style={{ margin: 0 }}>{sheet.when}</p></Part>}
      {sheet.details.length > 0 && (
        <Part title="Details">
          <dl className="details">{sheet.details.map((d, i) => <div key={i}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}</dl>
        </Part>
      )}
      {sheet.promised.length > 0 && (
        <Part title="We told them">
          <ul>{sheet.promised.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </Part>
      )}
    </section>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return <div><h4 style={{ margin: '0 0 4px' }}>{title}</h4>{children}</div>;
}

/** The caller's answers to the business's questions, as a definition list. */
export function Answers({ answers }: { answers: Record<string, string> }) {
  const rows = Object.entries(answers).filter(([, v]) => v?.trim());
  if (!rows.length) return null;
  return <dl className="details">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}
