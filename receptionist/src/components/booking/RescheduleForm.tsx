'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { SlotPicker, type PickerService, type PickerStaff, type PickerSlot, type LoadSlots } from './SlotPicker';

type Props = {
  service: PickerService;
  staff: PickerStaff[];
  initial: { staffId: string; date: string };
  loadSlots: LoadSlots;
  /** How the client will hear about the new time. */
  notice: string;
  move: (startsAtIso: string, staffId: string) => Promise<{ ok: boolean; message?: string }>;
};

export function RescheduleForm({ service, staff, initial, loadSlots, notice, move }: Props) {
  const router = useRouter();
  const [slot, setSlot] = useState<PickerSlot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="card stack" style={{ background: 'var(--bg)' }}>
      <SlotPicker idPrefix="rs" services={[service]} fixedService staff={staff} loadSlots={loadSlots} selected={slot}
        initial={{ serviceId: service.id, staffId: initial.staffId, date: initial.date }} onPick={(s) => { setSlot(s); setError(null); }} />
      <p className="note" style={{ margin: 0 }}>{notice}</p>
      {error && <p className="error" role="alert" style={{ margin: 0 }}>{error}</p>}
      <button type="button" className="primary" disabled={!slot || pending} onClick={() => start(async () => {
        const r = await move(slot!.start, slot!.staffId);
        if (!r.ok) { setError(r.message ?? 'Could not move the booking'); setSlot(null); return; }
        router.refresh();
      })}>{pending ? 'Moving…' : 'Move booking'}</button>
    </div>
  );
}
