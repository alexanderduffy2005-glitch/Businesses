import { notFound } from 'next/navigation';
import { requireBusiness, orNotFound } from '@/lib/session';
import { DELETED } from '@/core/clients';
import { getBooking } from '@/core/tenant';
import { can } from '@/core/access';
import { logAccess } from '@/core/privacy/access-log';
import { bookingMessages, clientNotice } from '@/core/notify/view';
import { CalendarScreen, readParams, type CalendarParams } from '@/components/calendar/CalendarScreen';
import { BookingPanel } from '@/components/booking/BookingPanel';
import { RescheduleForm } from '@/components/booking/RescheduleForm';
import { getSettings } from '@/core/settings';
import { localDate } from '@/core/time';
import { cancelBookingAction, saveOwnerNotesAction, rescheduleBookingAction, loadSlotsAction } from '../../actions';

type Props = { params: Promise<{ businessSlug: string; bookingId: string }>; searchParams: Promise<CalendarParams> };

export default async function BookingPage({ params, searchParams }: Props) {
  const { businessSlug, bookingId } = await params;
  const sp = await searchParams;
  const { db, business, user } = await requireBusiness(businessSlug);
  const d = await orNotFound(getBooking(db, business.id, bookingId));
  if (d.booking.status === 'cancelled') notFound();
  if (d.call && can(user, 'viewCalls')) await logAccess(db, user, business.id, 'call.opened', d.call.id, new Date());
  const { query } = readParams(sp);
  const back = `/b/${business.slug}/calendar?${query}`;
  const booking = {
    id: d.booking.id, businessName: business.name, source: d.booking.source,
    clientName: d.client.name, phone: d.client.phone === DELETED ? null : d.client.phone, email: d.client.email, address: d.client.address,
    serviceName: d.service.name, staffName: d.staff.name, startsAt: d.booking.startsAt, endsAt: d.booking.endsAt,
    clientNotes: d.booking.clientNotes, ownerNotes: d.booking.ownerNotes,
    call: !can(user, 'viewCalls') || !d.call ? null : { id: d.call.id, startedAt: d.call.startedAt, summary: d.call.summary, transcript: d.call.transcript, hasRecording: !!d.call.recordingPath, durationSeconds: d.call.durationSeconds,
      jobSheet: d.call.jobSheet, summaryStatus: d.call.summaryStatus },
    callHidden: !can(user, 'viewCalls') && !!d.call,
    callerAnswers: can(user, 'viewCalls') ? d.booking.callerAnswers : {},
    messages: await bookingMessages(db, user, business.id, d.booking.id),
    clientNotice: clientNotice(d.client, d.booking.startsAt <= new Date()),
    previousVisits: d.previousVisits, lastVisit: d.lastVisit,
  };
  const settings = await getSettings(db, business.id);
  return (
    <CalendarScreen db={db} business={business} sp={sp} aside={
      <BookingPanel
        booking={booking}
        closeHref={back}
        cancel={cancelBookingAction.bind(null, business.slug, d.booking.id, back)}
        saveNotes={saveOwnerNotesAction.bind(null, business.slug, d.booking.id)}
        reschedule={
          <RescheduleForm
            service={{ id: d.service.id, name: d.service.name, durationMinutes: d.service.durationMinutes }}
            staff={settings.staff.filter((m) => m.active).map((m) => ({ id: m.id, name: m.name, serviceIds: m.serviceIds }))}
            initial={{ staffId: d.booking.staffId, date: localDate(d.booking.startsAt) }}
            notice={clientNotice(d.client)}
            loadSlots={loadSlotsAction.bind(null, business.slug, d.booking.id)}
            move={rescheduleBookingAction.bind(null, business.slug, d.booking.id)}
          />
        }
      />
    } />
  );
}
