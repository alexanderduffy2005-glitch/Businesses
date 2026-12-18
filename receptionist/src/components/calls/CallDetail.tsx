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
export const ukPhone = (e164: string) => (e164.startsWith('+44') ? `0${e164.slice(3, 7)} ${e164.slice(7)}` : e164);
