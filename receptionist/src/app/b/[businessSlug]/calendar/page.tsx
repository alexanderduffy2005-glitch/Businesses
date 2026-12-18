import { requireBusiness } from '@/lib/session';
import { CalendarScreen, type CalendarParams } from '@/components/calendar/CalendarScreen';

type Props = { params: Promise<{ businessSlug: string }>; searchParams: Promise<CalendarParams> };

export default async function CalendarPage({ params, searchParams }: Props) {
  const { businessSlug } = await params;
  const sp = await searchParams;
  const { db, business } = await requireBusiness(businessSlug);
  return <CalendarScreen db={db} business={business} sp={sp} />;
}
