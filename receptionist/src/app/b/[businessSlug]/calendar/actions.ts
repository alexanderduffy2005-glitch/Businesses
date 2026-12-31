'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireBusiness } from '@/lib/session';
import { cancelBooking, rescheduleBooking, saveOwnerNotes, createBooking, findSlots } from '@/core/bookings';
import { findOrCreateClient, setClientEmail, InvalidPhoneError } from '@/core/clients';
import { ValidationError } from '@/core/setup';
import type { FormState } from '@/lib/settings-actions';
import { localDateTime, addDays, formatTime } from '@/core/time';
import type { NewBookingInput, CreateResult } from '@/components/booking/NewBookingForm';
import type { PickerSlot } from '@/components/booking/SlotPicker';
import { bookingErrorMessage } from '@/lib/booking-errors';

export type ActionResult = { ok: true; bookingId?: string } | { ok: false; message: string };

export async function cancelBookingAction(slug: string, bookingId: string, back: string): Promise<void> {
  const { db, business } = await requireBusiness(slug);
  await cancelBooking(db, business.id, bookingId, { actor: 'owner' });
  revalidatePath(`/b/${slug}`, 'layout');
  redirect(back);
}

export async function rescheduleBookingAction(slug: string, bookingId: string, startsAtIso: string, staffId: string): Promise<ActionResult> {
  const { db, business } = await requireBusiness(slug);
  try {
    await rescheduleBooking(db, business.id, bookingId, { startsAt: new Date(startsAtIso), staffId, actor: 'owner' });
  } catch (e) {
    const message = bookingErrorMessage(e);
    if (message) return { ok: false, message };
    throw e;
  }
  revalidatePath(`/b/${slug}`, 'layout');
  return { ok: true, bookingId };
}

export async function saveOwnerNotesAction(slug: string, bookingId: string, notes: string): Promise<void> {
  const { db, business } = await requireBusiness(slug);
  await saveOwnerNotes(db, business.id, bookingId, notes);
}

export async function saveClientEmailAction(slug: string, clientId: string, _: FormState, f: FormData): Promise<FormState> {
  const { db, business } = await requireBusiness(slug);
  try {
    await setClientEmail(db, business.id, clientId, String(f.get('email') ?? ''));
  } catch (e) {
    if (e instanceof ValidationError) return { ok: false, message: e.message };
    throw e;
  }
  revalidatePath(`/b/${slug}`, 'layout');
  return { ok: true, message: 'Saved' };
}

/** Free times for the owner on one day (no notice limits, no result cap). */
export async function loadSlotsAction(slug: string, excludeBookingId: string, serviceId: string, staffId: string, date: string): Promise<PickerSlot[]> {
  const { db, business } = await requireBusiness(slug);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  const slots = await findSlots(db, business.id, {
    serviceId, staffId: staffId || undefined, from: localDateTime(date), to: localDateTime(addDays(date, 1)), limit: 0, actor: 'owner', excludeBookingId: excludeBookingId || undefined,
  });
  return slots.map((s) => ({ staffId: s.staffId, start: s.start.toISOString(), label: formatTime(s.start) }));
}

export async function createBookingAction(slug: string, input: NewBookingInput): Promise<CreateResult> {
  const { db, business } = await requireBusiness(slug);
  if (!input.name.trim()) return { ok: false, message: 'Enter the client\'s name' };
  if (business.requiresAddress && !input.address.trim()) return { ok: false, message: 'Enter the client\'s address' };
  try {
    const client = await findOrCreateClient(db, business.id, { phone: input.phone, name: input.name, email: input.email, address: input.address });
    const b = await createBooking(db, business.id, {
      clientId: client.id, serviceId: input.serviceId, staffId: input.staffId, startsAt: new Date(input.startsAt),
      source: 'owner', actor: 'owner', clientNotes: input.clientNotes.trim() || null,
    });
    revalidatePath(`/b/${slug}`, 'layout');
    return { ok: true, bookingId: b.id };
  } catch (e) {
    if (e instanceof InvalidPhoneError) return { ok: false, message: 'That phone number doesn\'t look right' };
    const message = bookingErrorMessage(e);
    if (message) return { ok: false, message };
    throw e;
  }
}
