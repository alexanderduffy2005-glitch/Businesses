import { describe, it, expect } from 'vitest';
import { can, resolveBusinessId, type SessionUser } from './access';
import { NotFoundError } from './errors';

const founder: SessionUser = { id: 'f', role: 'founder', businessId: null };
const owner: SessionUser = { id: 'o', role: 'owner', businessId: 'biz-a' };
const staffUser: SessionUser = { id: 's', role: 'staff', businessId: 'biz-a' };

describe('can', () => {
  const actions = ['editSettings', 'editLockedService', 'viewBilling', 'manageBusinesses', 'viewCalls', 'managePersonalData'] as const;
  it.each([
    [founder, [true, true, true, true, true, true]],
    [owner, [true, false, true, false, true, true]],
    [staffUser, [false, false, false, false, false, false]],
  ] as const)('%o', (user, expected) => {
    expect(actions.map((a) => can(user, a))).toEqual(expected);
  });
});

describe('resolveBusinessId', () => {
  it('owners and staff always get their own business', () => {
    expect(resolveBusinessId(owner)).toBe('biz-a');
    expect(resolveBusinessId(staffUser, 'biz-a')).toBe('biz-a');
  });
  it('a different business for an owner is not found', () => {
    expect(() => resolveBusinessId(owner, 'biz-b')).toThrow(NotFoundError);
  });
  it('founder must name a business', () => {
    expect(resolveBusinessId(founder, 'biz-b')).toBe('biz-b');
    expect(() => resolveBusinessId(founder)).toThrow(NotFoundError);
  });
});
