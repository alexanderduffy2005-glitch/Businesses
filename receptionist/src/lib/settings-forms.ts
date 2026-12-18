import type { ServiceInput, StaffInput } from '@/core/setup';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Number.parseInt(str(f, k) || '0', 10);
/** A checkbox only posts when ticked, so the form sends a `<name>Field` marker to say the box was shown. */
const checkbox = (f: FormData, name: string, otherwise: boolean) => (f.has(`${name}Field`) ? f.get(name) === 'on' : otherwise);

export function hoursFrom(f: FormData, a: string, b: string) {
  const rows: { weekday: number; x: string; y: string }[] = [];
  for (let d = 0; d < 7; d++) {
    const x = str(f, `${a}_${d}`), y = str(f, `${b}_${d}`);
    if (x || y) rows.push({ weekday: d, x, y });
  }
  return rows;
}

export function parseServiceForm(f: FormData): ServiceInput {
  return {
    id: str(f, 'id') || undefined,
    name: str(f, 'name'),
    durationMinutes: int(f, 'durationMinutes'),
    bufferMinutes: int(f, 'bufferMinutes'),
    priceText: str(f, 'priceText'),
    active: checkbox(f, 'active', true),
    ...(f.has('lockedField') ? { locked: f.get('locked') === 'on' } : {}),
  };
}

export function parseStaffForm(f: FormData): StaffInput {
  return {
    id: str(f, 'id') || undefined,
    name: str(f, 'name'),
    active: checkbox(f, 'active', true),
    sortOrder: int(f, 'sortOrder'),
    serviceIds: f.getAll('serviceIds').map(String),
    hours: hoursFrom(f, 'starts', 'ends').map((r) => ({ weekday: r.weekday, starts: r.x, ends: r.y })),
  };
}
