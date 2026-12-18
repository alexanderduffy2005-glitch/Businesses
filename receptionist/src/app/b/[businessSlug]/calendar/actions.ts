'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireBusiness } from '@/lib/session';
import { cancelBooking, rescheduleBooking, saveOwnerNotes } from '@/core/bookings';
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
