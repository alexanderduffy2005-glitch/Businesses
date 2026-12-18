'use client';
import { useEffect, useRef, useState } from 'react';

export type PickerService = { id: string; name: string; durationMinutes: number };
export type PickerStaff = { id: string; name: string; serviceIds: string[] };
export type PickerSlot = { staffId: string; start: string; label: string };
export type LoadSlots = (serviceId: string, staffId: string, date: string) => Promise<PickerSlot[]>;

type Props = {
  services: PickerService[];
  staff: PickerStaff[];
  initial: { serviceId?: string; staffId?: string; date: string; at?: string };
  fixedService?: boolean;
  loadSlots: LoadSlots;
  selected: PickerSlot | null;
  onPick: (slot: PickerSlot | null, serviceId: string) => void;
  idPrefix: string;
};

/** Service → staff (or anyone) → day, then the free start times as buttons. */
export function SlotPicker({ services, staff, initial, fixedService, loadSlots, selected, onPick, idPrefix }: Props) {
  const [serviceId, setServiceId] = useState(initial.serviceId ?? services[0]?.id ?? '');
  const [staffId, setStaffId] = useState(initial.staffId ?? '');
  const [date, setDate] = useState(initial.date);
  const [result, setResult] = useState<{ key: string; slots: PickerSlot[] } | null>(null);
  const preselect = useRef(initial.at);
  const able = staff.filter((s) => s.serviceIds.includes(serviceId));
  const names = new Map(staff.map((s) => [s.id, s.name]));
  const effectiveStaff = able.some((s) => s.id === staffId) ? staffId : '';

  const key = `${serviceId}|${effectiveStaff}|${date}`;
  const slots = result?.key === key ? result.slots : null; // null while this day's times are loading

  useEffect(() => {
    let live = true;
    if (serviceId && date) loadSlots(serviceId, effectiveStaff, date).then((r) => {
      if (!live) return;
      setResult({ key, slots: r });
      const hit = preselect.current && r.find((x) => x.label === preselect.current);
      preselect.current = undefined;
      if (hit) onPick(hit, serviceId);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, loadSlots]);

  return (
    <div className="stack" style={{ gap: 10 }}>
      {!fixedService && (
        <label>Service
          <select id={`${idPrefix}-service`} value={serviceId} onChange={(e) => { setServiceId(e.target.value); onPick(null, e.target.value); }}>
            {services.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.durationMinutes} min)</option>)}
          </select>
        </label>
      )}
      <div className="row">
        <label style={{ flex: 1 }}>With
          <select id={`${idPrefix}-staff`} value={effectiveStaff} onChange={(e) => { setStaffId(e.target.value); onPick(null, serviceId); }}>
            <option value="">Anyone</option>
            {able.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label style={{ flex: 1 }}>Day
          <input id={`${idPrefix}-date`} type="date" value={date} onChange={(e) => { setDate(e.target.value); onPick(null, serviceId); }} />
        </label>
      </div>
      <div className="row" role="group" aria-label="Free times" style={{ gap: 6 }}>
        {slots === null && <span className="note">Finding free times…</span>}
        {slots?.length === 0 && <span className="note">No free times that day.</span>}
        {slots?.map((s) => {
          const on = selected?.start === s.start && selected.staffId === s.staffId;
          return (
            <button key={`${s.staffId}-${s.start}`} type="button" className={on ? 'primary' : ''} aria-pressed={on}
              aria-label={`${s.label} with ${names.get(s.staffId)}`} onClick={() => onPick(s, serviceId)}>
              {s.label}{!effectiveStaff && <span className="muted" style={{ fontWeight: 400 }}> {names.get(s.staffId)}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
