import { NotFoundError } from './errors';

export type Role = 'founder' | 'owner' | 'staff';
export type SessionUser = { id: string; role: Role; businessId: string | null; name?: string };
/** viewCalls covers summaries, transcripts and recordings, which may hold health details.
 *  managePersonalData covers downloading, deleting and the record of who opened what. */
export type Action = 'editSettings' | 'editLockedService' | 'viewBilling' | 'manageBusinesses' | 'viewCalls' | 'managePersonalData';

const RULES: Record<Role, Action[]> = {
  founder: ['editSettings', 'editLockedService', 'viewBilling', 'manageBusinesses', 'viewCalls', 'managePersonalData'],
  owner: ['editSettings', 'viewBilling', 'viewCalls', 'managePersonalData'],
  staff: [],
};

export function can(user: SessionUser, action: Action): boolean {
  return RULES[user.role].includes(action);
}

/** The business this user may act on. Asking for someone else's business is "not found", never "forbidden". */
export function resolveBusinessId(user: SessionUser, requested?: string): string {
  if (user.role === 'founder') {
    if (!requested) throw new NotFoundError();
    return requested;
  }
  if (!user.businessId || (requested && requested !== user.businessId)) throw new NotFoundError();
  return user.businessId;
}
