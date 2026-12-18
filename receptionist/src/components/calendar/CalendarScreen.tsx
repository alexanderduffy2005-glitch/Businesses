import Link from 'next/link';
import type { Db } from '@/db/client';
import type { Business } from '@/db/schema';
import { getCalendar } from '@/core/calendar';
import { addDays, localDate, localDateTime, formatDay } from '@/core/time';
import { DayView } from './DayView';
import { WeekView } from './WeekView';

export type CalendarParams = { date?: string; view?: string; new?: string; at?: string };

export function readParams(sp: CalendarParams) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? '') ? sp.date! : localDate(new Date());
  const view: 'day' | 'week' = sp.view === 'week' ? 'week' : 'day';
  return { date, view, query: `date=${date}&view=${view}` };
}

/** Calendar with its toolbar; `aside` (booking panel or new-booking form) sits beside it. */
export async function CalendarScreen({ db, business, sp, aside }: { db: Db; business: Business; sp: CalendarParams; aside?: React.ReactNode }) {
  const { date, view, query } = readParams(sp);
  const data = await getCalendar(db, business.id, { date, view });
  const base = `/b/${business.slug}/calendar`;
  const step = view === 'week' ? 7 : 1;
  const title = view === 'week'
    ? `Week of ${formatDay(localDateTime(data.days[0], 720))}`
    : formatDay(localDateTime(date, 720));
  return (
    <div className={`cal-screen${aside ? ' with-aside' : ''}`}>
      <div className="stack" style={{ minWidth: 0 }}>
        <div className="row cal-toolbar">
          <h1 style={{ margin: 0, marginRight: 'auto' }}>{title}</h1>
          <div className="row" role="group" aria-label="View">
            <Link className={`btn${view === 'day' ? ' primary' : ''}`} href={`${base}?date=${date}&view=day`}>Day</Link>
            <Link className={`btn${view === 'week' ? ' primary' : ''}`} href={`${base}?date=${date}&view=week`}>Week</Link>
          </div>
          <div className="row">
            <Link className="btn" aria-label="Previous" href={`${base}?date=${addDays(date, -step)}&view=${view}`}>‹</Link>
            <Link className="btn" href={`${base}?view=${view}`}>Today</Link>
            <Link className="btn" aria-label="Next" href={`${base}?date=${addDays(date, step)}&view=${view}`}>›</Link>
          </div>
          <Link className="btn primary" href={`${base}?${query}&new=any`}>+ New booking</Link>
        </div>
        {data.staff.length === 0
          ? <p className="card">No staff yet. Add staff in Settings to start taking bookings.</p>
          : view === 'day' ? <DayView data={data} basePath={base} query={query} /> : <WeekView data={data} basePath={base} query={query} />}
      </div>
      {aside && <aside className="cal-aside card">{aside}</aside>}
    </div>
  );
}
