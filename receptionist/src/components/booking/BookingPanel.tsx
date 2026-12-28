'use client';
import { displayPhone } from '@/core/phone';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import type { JobSheet as Sheet, TranscriptLine } from '@/db/schema';
import { JobSheet, Answers } from '@/components/calls/JobSheet';
import type { MessageView } from '@/core/notify/view';
import { Messages } from './Messages';
import { formatDay, formatTime, formatDateTime, formatShortDate } from '@/core/time';

export type PanelBooking = {
  id: string; businessName: string; source: 'ai' | 'owner';
  /** Null once the client has been deleted. */
  phone: string | null; clientName: string; email: string | null; address: string | null;
  serviceName: string; staffName: string; startsAt: Date; endsAt: Date;
  clientNotes: string | null; ownerNotes: string | null;
  call: {
    id: string; startedAt: Date; summary: string | null; transcript: TranscriptLine[] | null; hasRecording: boolean; durationSeconds: number;
    jobSheet: Sheet | null; summaryStatus: 'none' | 'pending' | 'done' | 'failed';
  } | null;
  /** Answers to the business's caller questions. Like calls, they can hold health details, so only viewCalls users get them. */
  callerAnswers: Record<string, string>;
  /** True when this viewer may not see call details (staff logins). */
  callHidden?: boolean;
  /** What has been sent about this booking. */
  messages: MessageView[];
  /** How the client will hear about a cancellation. */
  clientNotice: string;
  previousVisits: number;
  lastVisit: { startsAt: Date; serviceName: string } | null;
};

type Props = {
  booking: PanelBooking;
  cancel: () => Promise<void>;
  saveNotes: (notes: string) => Promise<void>;
  closeHref: string;
  reschedule?: React.ReactNode;
};

const minutes = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function BookingPanel({ booking: b, cancel, saveNotes, closeHref, reschedule }: Props) {
  const [confirming, setConfirming] = useState(false);
  const [showReschedule, setShowReschedule] = useState(false);
  const [notesState, setNotesState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [pending, start] = useTransition();
  const history = b.previousVisits === 0 || !b.lastVisit
    ? 'First visit'
    : `${b.previousVisits} previous visit${b.previousVisits === 1 ? '' : 's'} · last: ${formatShortDate(b.lastVisit.startsAt)} (${b.lastVisit.serviceName})`;

  return (
    <div className="stack panel">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>{b.clientName}</h2>
        <Link href={closeHref} aria-label="Close" className="btn">✕</Link>
      </div>
      <p style={{ margin: 0 }}>{b.serviceName} · {formatDay(b.startsAt)} {formatTime(b.startsAt)}–{formatTime(b.endsAt)} · with {b.staffName}</p>
      <p className="muted" style={{ margin: 0 }}>
        {b.phone && <a href={`tel:${b.phone}`}>{displayPhone(b.phone)}</a>}
        {b.email && <> · <a href={`mailto:${b.email}`}>{b.email}</a></>}
        {b.address && <><br />{b.address}</>}
      </p>
      {b.clientNotes && <p style={{ margin: 0 }}><strong>Caller&apos;s note:</strong> {b.clientNotes}</p>}
      {!b.callHidden && Object.values(b.callerAnswers).some((v) => v?.trim()) && (
        <div><strong>Caller’s answers</strong><Answers answers={b.callerAnswers} /></div>
      )}

      <div className="row">
        <button type="button" onClick={() => setShowReschedule((x) => !x)} aria-expanded={showReschedule}>Reschedule</button>
        {!confirming && <button type="button" className="danger" onClick={() => setConfirming(true)}>Cancel booking</button>}
      </div>
      {confirming && (
        <div className="card" role="alertdialog" aria-label="Confirm cancellation" style={{ borderColor: 'var(--coral)' }}>
          <p style={{ marginTop: 0 }}>Cancel this booking? {b.clientNotice}</p>
          <div className="row">
            <button type="button" className="danger confirm" disabled={pending} onClick={() => start(() => cancel())}>Yes, cancel it</button>
            <button type="button" onClick={() => setConfirming(false)}>Keep it</button>
          </div>
        </div>
      )}
      {showReschedule && reschedule}

      <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
      {b.call ? (
        <section className="stack" aria-label="Call summary" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>Call summary</h3>
          <p className="note" style={{ margin: 0 }}>Booked by phone, {formatDateTime(b.call.startedAt)} · {minutes(b.call.durationSeconds)}</p>
          {b.call.jobSheet || b.call.summaryStatus !== 'none'
            ? <JobSheet sheet={b.call.jobSheet} status={b.call.summaryStatus} />
            : b.call.summary && <p style={{ margin: 0 }}>{b.call.summary}</p>}
          {b.call.transcript && b.call.transcript.length > 0 && (
            <details>
              <summary>Transcript</summary>
              <div className="stack" style={{ gap: 6, marginTop: 8 }}>
                {b.call.transcript.map((l, i) => (
                  <p key={i} style={{ margin: 0 }}><strong>{l.speaker === 'agent' ? 'Agent' : 'Caller'}:</strong> {l.text}</p>
                ))}
              </div>
            </details>
          )}
          {b.call.hasRecording && <audio controls preload="none" src={`/api/recordings/${b.call.id}`} style={{ width: '100%' }} />}
        </section>
      ) : b.callHidden ? null : (
        <p className="note" style={{ margin: 0 }}>{b.source === 'owner' ? `Added by ${b.businessName} team` : 'No call recorded for this booking'}</p>
      )}

      <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
      <Messages messages={b.messages} />
      {b.phone && <p style={{ margin: 0 }}><strong>History:</strong> {history}</p>}
      <label>
        Your notes
        <textarea id={`owner-notes-${b.id}`} rows={3} defaultValue={b.ownerNotes ?? ''}
          onBlur={(e) => { const v = e.currentTarget.value; setNotesState('saving'); start(async () => { await saveNotes(v); setNotesState('saved'); }); }} />
      </label>
      {notesState !== 'idle' && <span role="status" className="note">{notesState === 'saving' ? 'Saving…' : 'Notes saved'}</span>}
    </div>
  );
}
