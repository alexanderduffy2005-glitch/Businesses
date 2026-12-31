'use server';
import { checkConnections, sendTest } from '@/core/connections';
import { getSenders } from '@/core/notify/senders';
import { getStore } from '@/core/stores';
import { requireFounder } from '@/lib/session';
import type { FormState } from '@/lib/run-action';

export type Checked = { name: string; ok: boolean; detail: string }[] | null;

export async function checkConnectionsAction(): Promise<Checked> {
  const { db } = await requireFounder();
  return checkConnections({ env: process.env, db, store: getStore });
}

export async function sendTestAction(_: FormState, form: FormData): Promise<FormState> {
  const { db } = await requireFounder();
  let senders;
  try { senders = getSenders(); } catch (e) { return { ok: false, message: e instanceof Error ? e.message : 'Messages are set up wrongly' }; }
  try { return { ok: true, message: await sendTest(db, senders, String(form.get('to') ?? ''), new Date()) }; } catch { return { ok: false, message: 'Choose someone on the approved list' }; }
}
