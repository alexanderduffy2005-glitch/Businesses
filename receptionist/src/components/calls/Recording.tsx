'use client';
import { useRef } from 'react';

/** Plays a call. Its link soon stops working, so if that happens part way through, this asks for a new one and carries on. */
export function Recording({ callId }: { callId: string }) {
  const triedAt = useRef(0);
  const resume = useRef<{ at: number; playing: boolean } | null>(null);
  return (
    <audio controls preload="none" src={`/api/recordings/${callId}`} style={{ width: '100%' }}
      onError={({ currentTarget: a }) => {
        if (!a.currentTime || a.currentTime === triedAt.current) return; // never started, or a new link did not help
        triedAt.current = a.currentTime;
        resume.current = { at: a.currentTime, playing: !a.paused };
        a.load();
      }}
      onLoadedMetadata={({ currentTarget: a }) => {
        const r = resume.current;
        if (!r) return;
        resume.current = null;
        a.currentTime = r.at;
        if (r.playing) void a.play().catch(() => {});
      }} />
  );
}
