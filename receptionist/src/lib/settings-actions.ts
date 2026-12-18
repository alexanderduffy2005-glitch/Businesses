'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import { getSessionUser } from '@/lib/session';
import {
  createBusiness, updateBusiness, upsertService, upsertStaff, setOpeningHours, addClosure, removeClosure, setFaqs, createUser,
  ValidationError,
} from '@/core/setup';
import { ForbiddenError, NotFoundError } from '@/core/errors';
import { localDateTime, addDays } from '@/core/time';

export type FormState = { ok: boolean; message: string } | null;

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Number.parseInt(str(f, k) || '0', 10);

async function run(fn: () => Promise<unknown>, done = 'Saved'): Promise<FormState> {
  try {
    await fn();
    revalidatePath('/', 'layout');
    return { ok: true, message: done };
  } catch (e) {
    if (e instanceof ValidationError) return { ok: false, message: e.message };
    if (e instanceof ForbiddenError) return { ok: false, message: e.message === 'Not allowed' ? "You don't have permission to change this." : e.message };
    if (e instanceof NotFoundError) return { ok: false, message: 'That item no longer exists.' };
    const msg = e instanceof Error ? e.message : '';
    if (/unique|duplicate/i.test(msg)) return { ok: false, message: 'That already exists.' };
    throw e;
  }
}

export async function createBusinessAction(_: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  let id = '';
  const r = await run(async () => { id = (await createBusiness(await getDb(), user, { name: str(f, 'name') })).id; });
  if (r?.ok) redirect(`/admin/${id}`);
  return r;
}

export async function saveBusinessAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => updateBusiness(await getDb(), user, businessId, {
    name: str(f, 'name'),
    phoneNumber: str(f, 'phoneNumber') || null,
    minNoticeMinutes: int(f, 'minNoticeMinutes'),
    cancelNoticeMinutes: int(f, 'cancelNoticeHours') * 60,
    maxDaysAhead: int(f, 'maxDaysAhead'),
    requiresAddress: f.get('requiresAddress') === 'on',
    agentName: str(f, 'agentName'),
    greeting: str(f, 'greeting') || null,
    leadQuestions: str(f, 'leadQuestions').split('\n').map((s) => s.trim()).filter(Boolean),
  }));
}

export async function saveNotificationsAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => updateBusiness(await getDb(), user, businessId, {
    notificationPrefs: { sms: f.get('sms') === 'on', email: f.get('email') === 'on', weeklyReport: f.get('weeklyReport') === 'on' },
  }));
}

export async function saveServiceAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => upsertService(await getDb(), user, businessId, {
    id: str(f, 'id') || undefined,
    name: str(f, 'name'),
    durationMinutes: int(f, 'durationMinutes'),
    bufferMinutes: int(f, 'bufferMinutes'),
    priceText: str(f, 'priceText'),
    active: f.get('active') !== null ? f.get('active') === 'on' : true,
    ...(f.has('lockedField') ? { locked: f.get('locked') === 'on' } : {}),
  }));
}

function hoursFrom(f: FormData, a: string, b: string) {
  const rows: { weekday: number; x: string; y: string }[] = [];
  for (let d = 0; d < 7; d++) {
    const x = str(f, `${a}_${d}`), y = str(f, `${b}_${d}`);
    if (x || y) rows.push({ weekday: d, x, y });
  }
  return rows;
}

export async function saveStaffAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => upsertStaff(await getDb(), user, businessId, {
    id: str(f, 'id') || undefined,
    name: str(f, 'name'),
    active: f.get('active') !== null ? f.get('active') === 'on' : true,
    sortOrder: int(f, 'sortOrder'),
    serviceIds: f.getAll('serviceIds').map(String),
    hours: hoursFrom(f, 'starts', 'ends').map((r) => ({ weekday: r.weekday, starts: r.x, ends: r.y })),
  }));
}

export async function saveOpeningHoursAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => setOpeningHours(await getDb(), user, businessId,
    hoursFrom(f, 'opens', 'closes').map((r) => ({ weekday: r.weekday, opens: r.x, closes: r.y }))));
}

export async function addClosureAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  const from = str(f, 'from'), to = str(f, 'to') || from;
  if (!from) return { ok: false, message: 'Pick a start date' };
  return run(async () => addClosure(await getDb(), user, businessId, {
    staffId: str(f, 'staffId') || null,
    startsAt: localDateTime(from), endsAt: localDateTime(addDays(to, 1)), reason: str(f, 'reason'),
  }), 'Closure added');
}

export async function removeClosureAction(businessId: string, closureId: string): Promise<void> {
  const user = await getSessionUser();
  await run(async () => removeClosure(await getDb(), user, businessId, closureId));
}

export async function saveFaqsAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  const qs = f.getAll('question').map(String), as = f.getAll('answer').map(String);
  const faqs = qs.map((question, i) => ({ question: question.trim(), answer: (as[i] ?? '').trim() })).filter((x) => x.question || x.answer);
  return run(async () => setFaqs(await getDb(), user, businessId, faqs));
}

export async function createUserAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => createUser(await getDb(), user, {
    email: str(f, 'email'), name: str(f, 'name'), role: str(f, 'role') === 'staff' ? 'staff' : 'owner', businessId, password: str(f, 'password'),
  }), 'User created');
}
