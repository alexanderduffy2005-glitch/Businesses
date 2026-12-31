import { displayPhone } from '@/core/phone';
import type { TranscriptLine } from '@/db/schema';

export function Transcript({ lines }: { lines: TranscriptLine[] | null }) {
  if (!lines?.length) return null;
  return (
    <details>
      <summary>Transcript</summary>
      <div className="stack" style={{ gap: 6, marginTop: 8 }}>
        {lines.map((l, i) => <p key={i} style={{ margin: 0 }}><strong>{l.speaker === 'agent' ? 'Agent' : 'Caller'}:</strong> {l.text}</p>)}
      </div>
    </details>
  );
}

export const duration = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
/** The caller's number, or a word for it when there is none to show. */
export const ukPhone = (phone: string) => (phone === 'deleted' ? 'Deleted caller' : displayPhone(phone));
