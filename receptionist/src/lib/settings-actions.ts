'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import { getSessionUser, requireFounder } from '@/lib/session';
import {
  createBusiness, updateBusiness, upsertService, upsertStaff, setOpeningHours, addClosure, removeClosure, setFaqs, createUser, removeUser, setUserRole, setPhonePaused,
  ValidationError,
} from '@/core/setup';
import { ForbiddenError, NotFoundError } from '@/core/errors';
import { localDateTime, addDays } from '@/core/time';
import { updateCompany } from '@/core/billing/company';
import { getPayments } from '@/core/billing/payments';
import { endPlan, sendPaymentLink, setPlan } from '@/core/billing/plans';
import { playPayment } from '@/core/billing/test-payments';
import { closeBusiness, reopenBusiness } from '@/core/privacy/closing';
import { parseGoLiveForm, parsePrivacyForm, parsePlanForm, parseNotificationsForm, parseServiceForm, parseStaffForm, hoursFrom, parseCallerQuestions } from './settings-forms';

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
    minNoticeMinutes: int(f, 'minNoticeMinutes'),
    cancelNoticeMinutes: int(f, 'cancelNoticeHours') * 60,
    maxDaysAhead: int(f, 'maxDaysAhead'),
    requiresAddress: f.get('requiresAddress') === 'on',
    agentName: str(f, 'agentName'),
    greeting: str(f, 'greeting') || null,
    textSender: str(f, 'textSender') || null,
    privateMessages: f.get('privateMessages') === 'on',
  }));
}

export async function savePhoneAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => updateBusiness(await getDb(), user, businessId, {
    phoneNumber: str(f, 'phoneNumber') || null,
    usualNumber: str(f, 'usualNumber') || null,
    voiceId: str(f, 'voiceId') || null,
    callerQuestions: parseCallerQuestions(f),
  }));
}

export async function saveNotificationsAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => updateBusiness(await getDb(), user, businessId, parseNotificationsForm(f)));
}

export async function savePrivacyAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => updateBusiness(await getDb(), user, businessId, parsePrivacyForm(f)));
}

export async function saveGoLiveAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => updateBusiness(await getDb(), user, businessId, parseGoLiveForm(f)));
}

export async function saveServiceAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => upsertService(await getDb(), user, businessId, parseServiceForm(f)));
}

export async function saveStaffAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => upsertStaff(await getDb(), user, businessId, parseStaffForm(f)));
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

export async function removeUserAction(businessId: string, userId: string): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => removeUser(await getDb(), user, businessId, userId), 'Login removed');
}

export async function setUserRoleAction(businessId: string, userId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => setUserRole(await getDb(), user, businessId, userId, str(f, 'role') === 'owner' ? 'owner' : 'staff'), 'Saved. They need to sign in again');
}

export async function pausePhoneAction(businessId: string, paused: boolean): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => setPhonePaused(await getDb(), user, businessId, paused, new Date()), paused ? 'Phone line paused' : 'Phone line is on');
}

export async function closeBusinessAction(businessId: string, typed: string): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => closeBusiness(await getDb(), getPayments(), user, businessId, typed, new Date()), 'Closed');
}

export async function reopenBusinessAction(businessId: string): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => reopenBusiness(await getDb(), user, businessId), 'Open again');
}

export async function savePlanAction(businessId: string, _: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => setPlan(await getDb(), getPayments(), user, businessId, parsePlanForm(f), new Date()), 'Plan saved');
}

export async function sendPaymentLinkAction(businessId: string): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => sendPaymentLink(await getDb(), user, businessId, new Date()), 'Payment link on its way to the owner');
}

export async function endPlanAction(businessId: string): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => endPlan(await getDb(), getPayments(), user, businessId, new Date()), 'The plan will end');
}

/** Test mode only: plays the owner's next bill being paid or refused. */
export async function pretendPaymentAction(businessId: string, what: 'paid' | 'failed'): Promise<FormState> {
  const { db } = await requireFounder();
  return run(() => playPayment(db, businessId, what, new Date()), what === 'paid' ? 'Pretended the bill was paid' : 'Pretended the payment failed');
}

export async function saveCompanyAction(_: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => updateCompany(await getDb(), user, { name: str(f, 'name'), vatRegistered: f.get('vatRegistered') === 'on' }));
}
