import type { BusinessPatch, ServiceInput, StaffInput } from '@/core/setup';
import type { CallerQuestion } from '@/db/schema';

/** How many question rows the Phone form can post. */
export const MAX_CALLER_QUESTIONS = 20;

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
    ...(f.has('mobile') ? { mobile: str(f, 'mobile') || null } : {}),
    ...(f.has('email') ? { email: str(f, 'email') || null } : {}),
    ...(f.has('sendJobSheetsField') ? { sendJobSheets: f.get('sendJobSheets') === 'on' } : {}),
  };
}

export function parseNotificationsForm(f: FormData): Pick<BusinessPatch, 'notifyMobile' | 'notifyEmail' | 'callBackHangUps' | 'notificationPrefs'> {
  const on = (k: string) => f.get(k) === 'on';
  return {
    notifyMobile: str(f, 'notifyMobile') || null,
    notifyEmail: str(f, 'notifyEmail') || null,
    callBackHangUps: on('callBackHangUps'),
    notificationPrefs: { sms: on('sms'), email: on('email'), weeklyReport: on('weeklyReport') },
  };
}

/** Rows are posted as cq_<field>_<index>; a row with no label and no wording is dropped. */
export function parseCallerQuestions(f: FormData): CallerQuestion[] {
  const out: CallerQuestion[] = [];
  for (let i = 0; i < MAX_CALLER_QUESTIONS + 4; i++) {
    const label = str(f, `cq_label_${i}`), question = str(f, `cq_question_${i}`);
    if (!label && !question) continue;
    const serviceIds = f.getAll(`cq_services_${i}`).map(String).filter(Boolean);
    out.push({
      id: str(f, `cq_id_${i}`) || crypto.randomUUID(),
      label, question,
      required: f.get(`cq_required_${i}`) === 'on',
      serviceIds: serviceIds.length ? serviceIds : null,
    });
  }
  return out;
}
