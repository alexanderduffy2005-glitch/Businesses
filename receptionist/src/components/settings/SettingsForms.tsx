import { ActionButton } from '@/components/ActionButton';
import { ActionForm } from '@/components/ActionForm';
import {
  saveBusinessAction, saveNotificationsAction, saveServiceAction, saveStaffAction, saveOpeningHoursAction,
  addClosureAction, removeClosureAction, saveFaqsAction, createUserAction, savePhoneAction, savePrivacyAction, removeUserAction, setUserRoleAction,
} from '@/lib/settings-actions';
import { MAX_CALLER_QUESTIONS } from '@/lib/settings-forms';
import type { Settings } from '@/core/settings';
import { textSenderFor } from '@/core/notify/text-sender';
import { displayPhone } from '@/core/phone';
import { WEEKDAYS, formatShortDate, localDate, addDays } from '@/core/time';

type Props = { s: Settings; founder: boolean };

function HoursGrid({ prefix, a, b, rows }: { prefix: string; a: string; b: string; rows: { weekday: number; x: string; y: string }[] }) {
  return (
    <table>
      <thead><tr><th>Day</th><th>From</th><th>To</th></tr></thead>
      <tbody>
        {WEEKDAYS.map((day, d) => {
          const r = rows.find((x) => x.weekday === d);
          return (
            <tr key={d}>
              <td>{day}</td>
              <td><input aria-label={`${day} from`} id={`${prefix}-${a}-${d}`} name={`${a}_${d}`} type="time" step={900} defaultValue={r?.x ?? ''} /></td>
              <td><input aria-label={`${day} to`} id={`${prefix}-${b}-${d}`} name={`${b}_${d}`} type="time" step={900} defaultValue={r?.y ?? ''} /></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function SettingsForms({ s, founder }: Props) {
  const id = s.business.id;
  const reachable = !!(s.business.notifyMobile || s.business.notifyEmail);
  // Offered until something is saved; after that, a removed email stays removed.
  const suggestedEmail = reachable ? '' : s.users.find((u) => u.role === 'owner')?.email ?? '';
  const bind = <T extends unknown[]>(fn: (businessId: string, ...rest: T) => unknown) => fn.bind(null, id);
  return (
    <div className="stack" style={{ gap: 28, maxWidth: 900 }}>
      {founder && (
        <section className="card" id="details">
          <h2>Business details</h2>
          <ActionForm action={bind(saveBusinessAction) as never}>
            <label>Name<input id="biz-name" name="name" defaultValue={s.business.name} required /></label>
            <div className="row">
              <label>Minimum notice (minutes)<input id="biz-min" name="minNoticeMinutes" type="number" min={0} defaultValue={s.business.minNoticeMinutes} /></label>
              <label>Cancellation notice (hours)<input id="biz-cancel" name="cancelNoticeHours" type="number" min={0} defaultValue={s.business.cancelNoticeMinutes / 60} /></label>
              <label>Book up to (days ahead)<input id="biz-ahead" name="maxDaysAhead" type="number" min={1} defaultValue={s.business.maxDaysAhead} /></label>
            </div>
            <label className="row" style={{ display: 'flex' }}><input id="biz-addr" name="requiresAddress" type="checkbox" style={{ width: 'auto' }} defaultChecked={s.business.requiresAddress} /> Ask callers for their address</label>
            <label>Name shown on texts (3 to 11 letters or numbers)<input id="biz-text-sender" name="textSender" defaultValue={s.business.textSender ?? ''} placeholder={textSenderFor(s.business)} maxLength={11} /></label>
            <label>Agent name<input id="biz-agent" name="agentName" defaultValue={s.business.agentName} /></label>
            <label>Greeting (leave blank for the standard one)<textarea id="biz-greeting" name="greeting" rows={2} defaultValue={s.business.greeting ?? ''} /></label>
            <label className="row" style={{ display: 'flex' }}><input id="biz-private" name="privateMessages" type="checkbox" style={{ width: 'auto' }} defaultChecked={s.business.privateMessages} /> Keep details out of messages</label>
            <p className="note">Texts and emails then leave out the service, the caller&apos;s answers and the job sheet. Switch this on for any business that handles health information.</p>
          </ActionForm>
        </section>
      )}
      {founder && (
        <section className="card" id="phone">
          <h2>Phone</h2>
          <ActionForm action={bind(savePhoneAction) as never}>
            <label>Phone number (the AI line)<input id="phone-number" name="phoneNumber" defaultValue={s.business.phoneNumber ?? ''} placeholder="+44…" /></label>
            <label>Their usual number (the one they forward to us)<input id="phone-usual" name="usualNumber" defaultValue={s.business.usualNumber ?? ''} placeholder="+44…" /></label>
            <label>Voice id (from the voice library)<input id="phone-voice" name="voiceId" defaultValue={s.business.voiceId ?? ''} placeholder="Standard British voice" /></label>
            <h3 style={{ margin: '8px 0 0' }}>Questions to ask callers</h3>
            <p className="muted" style={{ margin: 0 }}>The answers appear on the booking and the job sheet. Leave services empty to ask for every service.</p>
            {[...s.business.callerQuestions, ...Array.from({ length: 4 }, () => null)].slice(0, MAX_CALLER_QUESTIONS).map((q, i) => (
              <fieldset key={q?.id ?? `new-${i}`} className="stack" style={{ gap: 6, border: '1px solid var(--line, #ddd)', borderRadius: 8, padding: 10 }}>
                {q && <input type="hidden" name={`cq_id_${i}`} value={q.id} />}
                <div className="row">
                  <label>Label<input id={`cq-label-${i}`} name={`cq_label_${i}`} defaultValue={q?.label ?? ''} placeholder="Postcode" /></label>
                  <label style={{ flex: 2 }}>Question<input id={`cq-question-${i}`} name={`cq_question_${i}`} defaultValue={q?.question ?? ''} placeholder="What's your postcode?" /></label>
                </div>
                <div className="row">
                  <label className="row" style={{ display: 'flex' }}><input id={`cq-required-${i}`} name={`cq_required_${i}`} type="checkbox" style={{ width: 'auto' }} defaultChecked={q?.required ?? false} /> Required</label>
                  <label>Only for these services
                    <select id={`cq-services-${i}`} name={`cq_services_${i}`} multiple defaultValue={q?.serviceIds ?? []}>
                      {s.services.map((svc) => <option key={svc.id} value={svc.id}>{svc.name}</option>)}
                    </select>
                  </label>
                </div>
              </fieldset>
            ))}
          </ActionForm>
        </section>
      )}

      <section className="card" id="notifications">
        <h2>Notifications</h2>
        {!reachable && <p className="note">Nothing is sent until you save a mobile number or email.</p>}
        <ActionForm action={bind(saveNotificationsAction) as never}>
          <div className="row">
            <label>Mobile<input id="notify-mobile" name="notifyMobile" type="tel" defaultValue={s.business.notifyMobile ? displayPhone(s.business.notifyMobile) : ''} placeholder="07…" /></label>
            <label>Email<input id="notify-email" name="notifyEmail" type="email" defaultValue={s.business.notifyEmail ?? suggestedEmail} /></label>
          </div>
          {([['sms', 'Text me after each call'], ['email', 'Email me after each call'], ['weeklyReport', 'Weekly report by email']] as const).map(([k, label]) => (
            <label key={k} className="row" style={{ display: 'flex' }}>
              <input id={`notify-${k}`} name={k} type="checkbox" style={{ width: 'auto' }} defaultChecked={s.business.notificationPrefs[k]} /> {label}
            </label>
          ))}
          <label className="row" style={{ display: 'flex' }}>
            <input id="notify-callback" name="callBackHangUps" type="checkbox" style={{ width: 'auto' }} defaultChecked={s.business.callBackHangUps} /> Ring back callers who hang up before getting help
          </label>
        </ActionForm>
      </section>

      <section className="card" id="privacy">
        <h2>Privacy</h2>
        <ActionForm action={bind(savePrivacyAction) as never}>
          <div className="row">
            <label>Keep recordings for (days)<input id="privacy-days" name="recordingDays" type="number" min={30} max={365} required defaultValue={s.business.recordingDays} /></label>
            <label style={{ flex: 2 }}>Who people contact about their data<input id="privacy-contact" name="privacyContact" maxLength={200} defaultValue={s.business.privacyContact ?? ''} placeholder="An email address or phone number" /></label>
          </div>
          <p className="note">Between 30 and 365 days. This and the contact are shown to everyone on your <a href={`/privacy/${s.business.slug}`} target="_blank" rel="noreferrer">privacy page</a>. Link to it from your website.</p>
        </ActionForm>
      </section>

      <section className="card" id="hours">
        <h2>Opening hours</h2>
        <p className="note">Leave a day blank when you&apos;re closed.</p>
        <ActionForm action={bind(saveOpeningHoursAction) as never}>
          <HoursGrid prefix="open" a="opens" b="closes" rows={s.openingHours.map((h) => ({ weekday: h.weekday, x: h.opens, y: h.closes }))} />
        </ActionForm>
      </section>

      <section className="card" id="services">
        <h2>Services</h2>
        <div className="stack">
          {[...s.services, null].map((svc) => {
            const locked = !!svc?.locked && !founder;
            return (
              <details key={svc?.id ?? 'new'} className="card" style={{ background: 'var(--bg)' }}>
                <summary><strong>{svc ? svc.name : '+ Add a service'}</strong>{svc && <span className="muted"> · {svc.durationMinutes} min · {svc.priceText}{svc.locked ? ' · locked' : ''}{svc.active ? '' : ' · hidden'}</span>}</summary>
                {locked ? <p className="note">Locked by your account manager.</p> : (
                  <ActionForm action={bind(saveServiceAction) as never} resetOnSuccess={!svc}>
                    {svc && <input type="hidden" name="id" value={svc.id} />}
                    <label>Name<input id={`svc-name-${svc?.id ?? 'new'}`} name="name" defaultValue={svc?.name} required /></label>
                    <div className="row">
                      <label>Length (minutes)<input id={`svc-len-${svc?.id ?? 'new'}`} name="durationMinutes" type="number" min={5} step={5} defaultValue={svc?.durationMinutes ?? 30} /></label>
                      <label>Gap after (minutes)<input id={`svc-buf-${svc?.id ?? 'new'}`} name="bufferMinutes" type="number" min={0} step={5} defaultValue={svc?.bufferMinutes ?? 0} /></label>
                      <label>Price<input id={`svc-price-${svc?.id ?? 'new'}`} name="priceText" defaultValue={svc?.priceText} placeholder="£45, from £30, on quote" /></label>
                    </div>
                    {svc && <input type="hidden" name="activeField" value="1" />}
                    {svc && <label className="row" style={{ display: 'flex' }}><input id={`svc-active-${svc.id}`} name="active" type="checkbox" style={{ width: 'auto' }} defaultChecked={svc.active} /> Offered to callers</label>}
                    {founder && (<><input type="hidden" name="lockedField" value="1" /><label className="row" style={{ display: 'flex' }}><input id={`svc-lock-${svc?.id ?? 'new'}`} name="locked" type="checkbox" style={{ width: 'auto' }} defaultChecked={svc?.locked} /> Lock (owner can&apos;t edit)</label></>)}
                  </ActionForm>
                )}
              </details>
            );
          })}
        </div>
      </section>

      <section className="card" id="staff">
        <h2>Staff</h2>
        <div className="stack">
          {[...s.staff, null].map((m) => (
            <details key={m?.id ?? 'new'} className="card" style={{ background: 'var(--bg)' }}>
              <summary><strong>{m ? m.name : '+ Add a staff member'}</strong>{m && !m.active && <span className="muted"> · not taking bookings</span>}</summary>
              <ActionForm action={bind(saveStaffAction) as never} resetOnSuccess={!m}>
                {m && <input type="hidden" name="id" value={m.id} />}
                <div className="row">
                  <label>Name<input id={`staff-name-${m?.id ?? 'new'}`} name="name" defaultValue={m?.name} required /></label>
                  <label>Column order<input id={`staff-order-${m?.id ?? 'new'}`} name="sortOrder" type="number" defaultValue={m?.sortOrder ?? s.staff.length} /></label>
                </div>
                <div className="row">
                  <label>Mobile<input id={`staff-mobile-${m?.id ?? 'new'}`} name="mobile" type="tel" defaultValue={m?.mobile ? displayPhone(m.mobile) : ''} placeholder="07…" /></label>
                  <label>Email<input id={`staff-email-${m?.id ?? 'new'}`} name="email" type="email" defaultValue={m?.email ?? ''} /></label>
                </div>
                <input type="hidden" name="sendJobSheetsField" value="1" />
                <label className="row" style={{ display: 'flex' }}><input id={`staff-sheets-${m?.id ?? 'new'}`} name="sendJobSheets" type="checkbox" style={{ width: 'auto' }} defaultChecked={m?.sendJobSheets ?? false} /> Send this person job sheets for their bookings</label>
                {m && <input type="hidden" name="activeField" value="1" />}
                {m && <label className="row" style={{ display: 'flex' }}><input id={`staff-active-${m.id}`} name="active" type="checkbox" style={{ width: 'auto' }} defaultChecked={m.active} /> Taking bookings</label>}
                <fieldset className="row" style={{ border: 0, padding: 0 }}>
                  <legend className="muted" style={{ fontSize: 14 }}>Services they do</legend>
                  {s.services.map((svc) => (
                    <label key={svc.id} className="row" style={{ display: 'flex' }}>
                      <input id={`staff-${m?.id ?? 'new'}-svc-${svc.id}`} type="checkbox" name="serviceIds" value={svc.id} style={{ width: 'auto' }} defaultChecked={m?.serviceIds.includes(svc.id)} /> {svc.name}
                    </label>
                  ))}
                </fieldset>
                <HoursGrid prefix={`staff-${m?.id ?? 'new'}`} a="starts" b="ends" rows={(m?.hours ?? s.openingHours.map((h) => ({ weekday: h.weekday, starts: h.opens, ends: h.closes }))).map((h) => ({ weekday: h.weekday, x: h.starts, y: h.ends }))} />
              </ActionForm>
            </details>
          ))}
        </div>
      </section>

      <section className="card" id="closures">
        <h2>Holidays and closures</h2>
        <ul>
          {s.closures.filter((c) => c.endsAt > new Date()).map((c) => (
            <li key={c.id} className="row">
              <span>{formatShortDate(c.startsAt)} – {formatShortDate(new Date(c.endsAt.getTime() - 1))} · {c.staffId ? s.staff.find((m) => m.id === c.staffId)?.name : 'Whole business'}{c.reason ? ` · ${c.reason}` : ''}</span>
              <form action={removeClosureAction.bind(null, id, c.id)}><button type="submit">Remove</button></form>
            </li>
          ))}
        </ul>
        <ActionForm action={bind(addClosureAction) as never} submitLabel="Add closure" resetOnSuccess>
          <div className="row">
            <label>From<input id="closure-from" name="from" type="date" min={localDate(new Date())} required /></label>
            <label>To<input id="closure-to" name="to" type="date" min={localDate(new Date())} defaultValue={addDays(localDate(new Date()), 0)} /></label>
            <label>Who<select id="closure-staff" name="staffId"><option value="">Whole business</option>{s.staff.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          </div>
          <label>Reason<input id="closure-reason" name="reason" placeholder="Bank holiday" /></label>
        </ActionForm>
      </section>

      <section className="card" id="faqs">
        <h2>FAQs the agent can answer</h2>
        <p className="note">The agent only says what&apos;s written here. Clear both boxes to remove one.</p>
        <ActionForm action={bind(saveFaqsAction) as never}>
          {[...s.business.faqs, { question: '', answer: '' }].map((f, i) => (
            <div key={i} className="row" style={{ alignItems: 'start' }}>
              <label style={{ flex: '1 1 220px' }}>Question<input id={`faq-q-${i}`} name="question" defaultValue={f.question} /></label>
              <label style={{ flex: '2 1 320px' }}>Answer<textarea id={`faq-a-${i}`} name="answer" rows={2} defaultValue={f.answer} /></label>
            </div>
          ))}
        </ActionForm>
      </section>

      {founder && (
        <section className="card" id="users">
          <h2>Logins</h2>
          <ul className="people">
            {s.users.map((u) => (
              <li key={u.id} aria-label={u.name}>
                <span>{u.name} · {u.email}{u.twoStepOnAt && ' · two-step on'}</span>
                <ActionForm key={u.role} action={setUserRoleAction.bind(null, id, u.id)} submitLabel="Change" className="row">
                  <label>Role<select id={`role-${u.id}`} name="role" defaultValue={u.role}><option value="owner">Owner</option><option value="staff">Staff</option></select></label>
                </ActionForm>
                <ActionButton action={removeUserAction.bind(null, id, u.id)} className="danger" confirm={`Remove ${u.name}'s login? They will be signed out at once.`}>Remove</ActionButton>
              </li>
            ))}
          </ul>
          <ActionForm action={bind(createUserAction) as never} submitLabel="Create login" resetOnSuccess>
            <div className="row">
              <label>Name<input id="user-name" name="name" required /></label>
              <label>Email<input id="user-email" name="email" type="email" required /></label>
              <label>Role<select id="user-role" name="role"><option value="owner">Owner</option><option value="staff">Staff</option></select></label>
              <label>Temporary password<input id="user-password" name="password" type="password" minLength={8} required /></label>
            </div>
          </ActionForm>
        </section>
      )}
    </div>
  );
}
