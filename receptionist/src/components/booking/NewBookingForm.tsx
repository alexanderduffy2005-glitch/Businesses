'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SlotPicker, type PickerService, type PickerStaff, type PickerSlot, type LoadSlots } from './SlotPicker';

export type NewBookingInput = {
  name: string; phone: string; email: string; address: string; clientNotes: string;
  serviceId: string; staffId: string; startsAt: string;
};
export type CreateResult = { ok: true; bookingId: string } | { ok: false; message: string };

type Props = {
  services: PickerService[];
  staff: PickerStaff[];
  requiresAddress: boolean;
  defaults: { date: string; staffId?: string; at?: string };
  create: (input: NewBookingInput) => Promise<CreateResult>;
  loadSlots: LoadSlots;
  closeHref: string;
  /** Where to go after booking; `{id}` is replaced with the new booking's id. */
  bookingHref?: string;
};

export function NewBookingForm({ services, staff, requiresAddress, defaults, create, loadSlots, closeHref, bookingHref }: Props) {
  const router = useRouter();
  const [slot, setSlot] = useState<PickerSlot | null>(null);
  const [serviceId, setServiceId] = useState(services[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (!slot) { setError('Pick a time'); return; }
    const input: NewBookingInput = {
      name: String(f.get('name') ?? ''), phone: String(f.get('phone') ?? ''), email: String(f.get('email') ?? ''),
      address: String(f.get('address') ?? ''), clientNotes: String(f.get('clientNotes') ?? ''),
      serviceId, staffId: slot.staffId, startsAt: slot.start,
    };
    setError(null);
    start(async () => {
      const r = await create(input);
      if (!r.ok) { setError(r.message); if (/taken/.test(r.message)) setSlot(null); return; }
      router.push(bookingHref ? bookingHref.replace('{id}', r.bookingId) : closeHref);
    });
  }

  if (services.length === 0) return <p>Add a service in Settings before taking bookings.</p>;
  return (
    <form onSubmit={submit} className="stack" aria-label="New booking">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>New booking</h2>
        <Link href={closeHref} aria-label="Close" className="btn">✕</Link>
      </div>
      <label>Client name<input id="nb-name" name="name" required autoComplete="off" /></label>
      <label>Phone<input id="nb-phone" name="phone" type="tel" required autoComplete="off" /></label>
      <label>Email (optional)<input id="nb-email" name="email" type="email" autoComplete="off" /></label>
      {requiresAddress && <label>Address<textarea id="nb-address" name="address" rows={2} /></label>}
      <SlotPicker idPrefix="nb" services={services} staff={staff} loadSlots={loadSlots} selected={slot}
        initial={{ date: defaults.date, staffId: defaults.staffId, at: defaults.at }}
        onPick={(s, sid) => { setSlot(s); setServiceId(sid); setError(null); }} />
      <label>Notes (optional)<textarea id="nb-notes" name="clientNotes" rows={2} /></label>
      {error && <p className="error" role="alert" style={{ margin: 0 }}>{error}</p>}
      <button className="primary" type="submit" disabled={pending}>{pending ? 'Booking…' : 'Book'}</button>
    </form>
  );
}
