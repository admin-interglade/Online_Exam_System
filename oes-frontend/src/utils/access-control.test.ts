import { ROLES } from '@/constants/roles';
import { type SessionUser } from '@/types/auth';

import { hasAccess } from './access-control';

const user: SessionUser = {
  id: '1',
  displayName: 'Test',
  roles: [ROLES.SCHOOL_ADMIN],
  permissions: ['a', 'b'],
  dashboard: ROLES.SCHOOL_ADMIN,
};

describe('hasAccess', () => {
  it('denies everything without a user', () => {
    expect(hasAccess(null, undefined)).toBe(false);
  });

  it('allows any signed-in user when there is no requirement', () => {
    expect(hasAccess(user, undefined)).toBe(true);
  });

  it('requires at least one matching role', () => {
    expect(hasAccess(user, { anyRole: [ROLES.STUDENT, ROLES.SCHOOL_ADMIN] })).toBe(true);
    expect(hasAccess(user, { anyRole: [ROLES.PORTAL_ADMIN] })).toBe(false);
  });

  it('requires every listed permission', () => {
    expect(hasAccess(user, { allPermissions: ['a', 'b'] })).toBe(true);
    expect(hasAccess(user, { allPermissions: ['a', 'c'] })).toBe(false);
  });

  it('requires both roles and permissions when both are given', () => {
    expect(hasAccess(user, { anyRole: [ROLES.SCHOOL_ADMIN], allPermissions: ['c'] })).toBe(false);
  });
});
