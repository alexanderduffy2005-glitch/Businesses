import Link from 'next/link';
import type { CalendarData } from '@/core/calendar';
import { formatTime, localDateTime, localDate } from '@/core/time';

type Props = { data: CalendarData; basePath: string; query: string };

/** Minutes since the visible day's start, as a percentage of the visible day. */
export function position(d: Date, day: string, startHour: number, endHour: number) {
  const dayStart = localDateTime(day, startHour * 60).getTime();
  return ((d.getTime() - dayStart) / 60000 / ((endHour - startHour) * 60)) * 100;
}

const pct = (n: number) => `${Math.round(n * 1000) / 1000}%`;

export function DayView({ data, basePath, query }: Props) {
  const day = data.days[0];
  const hours = Array.from({ length: data.endHour - data.startHour }, (_, i) => data.startHour + i);
  const slots = Array.from({ length: (data.endHour - data.startHour) * 2 }, (_, i) => data.startHour * 60 + i * 30);
  return (
    <div className="cal" style={{ ['--cols' as string]: Math.max(1, data.staff.length) }}>
      <div className="cal-head">
        <div />
        {data.staff.map((s) => <div key={s.id} className="cal-colname">{s.name}</div>)}
      </div>
      <div className="cal-body" style={{ ['--hours' as string]: hours.length }}>
        <div className="cal-times" aria-hidden>
          {hours.map((h) => <div key={h}>{String(h).padStart(2, '0')}:00</div>)}
        </div>
        {data.staff.map((s) => (
          <section key={s.id} className="cal-col" aria-label={s.name}>
            {slots.map((m) => (
              <Link key={m} className="cal-empty" tabIndex={-1} aria-hidden
                href={`${basePath}?${query}&new=${s.id}&at=${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`}
                style={{ top: pct(((m - data.startHour * 60) / ((data.endHour - data.startHour) * 60)) * 100), height: pct(100 / slots.length) }} />
            ))}
            {data.bookings.filter((b) => b.staffId === s.id && localDate(b.startsAt) === day).map((b) => {
              const top = position(b.startsAt, day, data.startHour, data.endHour);
              const bottom = position(b.endsAt, day, data.startHour, data.endHour);
              const label = `${b.clientName}, ${b.serviceName}, ${formatTime(b.startsAt)}–${formatTime(b.endsAt)}`;
              return (
                <Link key={b.id} href={`${basePath}/booking/${b.id}?${query}`} aria-label={label}
                  className={`cal-block${b.source === 'ai' ? ' ai' : ''}`} style={{ top: pct(top), height: pct(bottom - top) }}>
                  <strong>{b.clientName}</strong>
                  <span>{b.serviceName}</span>
                </Link>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
