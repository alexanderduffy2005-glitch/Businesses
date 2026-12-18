import { requireBusiness } from '@/lib/session';
import { CalendarScreen, readParams, type CalendarParams } from '@/components/calendar/CalendarScreen';
import { NewBookingForm } from '@/components/booking/NewBookingForm';
import { getSettings } from '@/core/settings';
import { createBookingAction, loadSlotsAction } from './actions';

type Props = { params: Promise<{ businessSlug: string }>; searchParams: Promise<CalendarParams> };

export default async function CalendarPage({ params, searchParams }: Props) {
  const { businessSlug } = await params;
  const sp = await searchParams;
  const { db, business } = await requireBusiness(businessSlug);
  let aside: React.ReactNode;
  if (sp.new) {
    const s = await getSettings(db, business.id);
    const { date, query } = readParams(sp);
    const base = `/b/${business.slug}/calendar`;
    aside = (
      <NewBookingForm
        key={`${sp.new}-${sp.at}-${date}`}
        services={s.services.filter((x) => x.active).map((x) => ({ id: x.id, name: x.name, durationMinutes: x.durationMinutes }))}
        staff={s.staff.filter((m) => m.active).map((m) => ({ id: m.id, name: m.name, serviceIds: m.serviceIds }))}
        requiresAddress={business.requiresAddress}
        defaults={{ date, staffId: sp.new === 'any' ? undefined : sp.new, at: sp.at }}
        create={createBookingAction.bind(null, business.slug)}
        loadSlots={loadSlotsAction.bind(null, business.slug, '')}
        closeHref={`${base}?${query}`}
        bookingHref={`${base}/booking/{id}?${query}`}
      />
    );
  }
  return <CalendarScreen db={db} business={business} sp={sp} aside={aside} />;
}
