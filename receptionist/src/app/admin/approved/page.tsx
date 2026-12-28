import { requireFounder } from '@/lib/session';
import { ActionButton } from '@/components/ActionButton';
import { ActionForm } from '@/components/ActionForm';
import { displayPhone } from '@/core/phone';
import { listApproved } from '@/core/stage';
import { addApprovedAction, removeApprovedAction } from '@/lib/stage-actions';

export default async function ApprovedPage() {
  const { db } = await requireFounder();
  const list = await listApproved(db);
  return (
    <div className="stack" style={{ maxWidth: 800 }}>
      <h1>Approved list</h1>
      <p style={{ margin: 0 }}>While a business is practising, only these people can ring it, and only they get its texts, emails and call-backs. Ask each person before you add them.</p>
      <section className="card">
        {list.length === 0 && <p className="muted" style={{ margin: 0 }}>Nobody yet. Add yourself first.</p>}
        <ul className="people">
          {list.map((a) => (
            <li key={a.id} aria-label={a.name}>
              <span>{[a.name, a.mobile && displayPhone(a.mobile), a.email].filter(Boolean).join(' · ')}</span>
              <ActionButton action={removeApprovedAction.bind(null, a.id)} className="danger" confirm={`Remove ${a.name}?`}>Remove</ActionButton>
            </li>
          ))}
        </ul>
      </section>
      <section className="card">
        <h2>Add someone</h2>
        <ActionForm action={addApprovedAction} submitLabel="Add" resetOnSuccess>
          <label>Name<input id="approved-name" name="name" required /></label>
          <div className="row">
            <label>Phone number they ring from<input id="approved-mobile" name="mobile" type="tel" /></label>
            <label>Email<input id="approved-email" name="email" type="email" /></label>
          </div>
        </ActionForm>
      </section>
    </div>
  );
}
