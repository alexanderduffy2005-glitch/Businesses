import Link from 'next/link';
import type { CalendarData } from '@/core/calendar';
import { formatTime, formatDay, localDateTime, localDate } from '@/core/time';
import { position, isShort, lanes } from './DayView';

export function WeekView({ data, basePath, query }: { data: CalendarData; basePath: string; query: string }) {
  const hours = Array.from({ length: data.endHour - data.startHour }, (_, i) => data.startHour + i);
  const staffName = new Map(data.staff.map((s) => [s.id, s.name]));
  return (
    <div className="cal week" style={{ ['--cols' as string]: 7 }}>
      <div className="cal-head">
        <div />
        {data.days.map((d) => (
          <Link key={d} className="cal-colname" href={`${basePath}?date=${d}&view=day`}>{formatDay(localDateTime(d, 12 * 60))}</Link>
        ))}
      </div>
      <div className="cal-body" style={{ ['--hours' as string]: hours.length }}>
        <div className="cal-times" aria-hidden>{hours.map((h) => <div key={h}>{String(h).padStart(2, '0')}:00</div>)}</div>
        {data.days.map((d) => (
          <section key={d} className="cal-col" aria-label={formatDay(localDateTime(d, 12 * 60))}>
            {(() => { const dayBookings = data.bookings.filter((b) => localDate(b.startsAt) === d); const lane = lanes(dayBookings); return dayBookings.map((b) => {
              const { lane: n, of } = lane.get(b.id)!;
              const top = position(b.startsAt, d, data.startHour, data.endHour);
              const bottom = position(b.endsAt, d, data.startHour, data.endHour);
              const who = staffName.get(b.staffId) ?? '';
              return (
                <Link key={b.id} href={`${basePath}/booking/${b.id}?${query}`}
                  aria-label={`${b.clientName}, ${b.serviceName}, ${formatTime(b.startsAt)}–${formatTime(b.endsAt)}, with ${who}`}
                  title={`${b.clientName}, ${b.serviceName}, ${formatTime(b.startsAt)}–${formatTime(b.endsAt)}, with ${who}`}
                  className={`cal-block${b.source === 'ai' ? ' ai' : ''}${isShort(b) ? ' short' : ''}`}
                  style={{ top: `${top}%`, height: `${bottom - top}%`, left: `${(n / of) * 100}%`, width: `${100 / of}%` }}>
                  <strong>{b.clientName}</strong>
                  <span>{b.serviceName} · {who.charAt(0)}</span>
                </Link>
              );
            }); })()}
          </section>
        ))}
      </div>
    </div>
  );
}
