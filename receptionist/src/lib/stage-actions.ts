'use server';
import { getDb } from '@/db';
import { addApproved, removeApproved, setStage } from '@/core/stage';
import { getSessionUser } from '@/lib/session';
import { run, type FormState } from '@/lib/run-action';

const str = (f: FormData, k: string) => String(f.get(k) ?? '');

export async function setStageAction(businessId: string, stage: 'practice' | 'live'): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => setStage(await getDb(), user, businessId, stage), stage === 'live' ? 'This business is live' : 'Back in practice');
}

export async function addApprovedAction(_: FormState, f: FormData): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => addApproved(await getDb(), user, { name: str(f, 'name'), mobile: str(f, 'mobile'), email: str(f, 'email') }), 'Added');
}

export async function removeApprovedAction(id: string): Promise<FormState> {
  const user = await getSessionUser();
  return run(async () => removeApproved(await getDb(), user, id), 'Removed');
}
