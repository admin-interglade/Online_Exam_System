import { describe, expect, it } from 'vitest';

import {
  type ActionContext,
  adminActions,
  adminStatus,
  organizationAdminsLockKey,
  removesSignInOrganizationAdmin,
} from '../../src/modules/auth/admin-accounts.rules.js';

const base: ActionContext = {
  status: 'ACTIVE',
  role: 'PORTAL_ADMIN',
  lastSignInOrganizationAdmin: false,
  canResendInvitation: false,
  emailResetEnabled: true,
};

describe('admin account status', () => {
  it('derives ACTIVE, INVITATION_PENDING and INACTIVE', () => {
    expect(adminStatus('ACTIVE', null)).toBe('ACTIVE');
    expect(adminStatus('ACTIVE', 'ACCEPTED')).toBe('ACTIVE');
    for (const pending of ['PENDING', 'SENT', 'FAILED'] as const) {
      expect(adminStatus('ACTIVE', pending)).toBe('INVITATION_PENDING');
    }
    expect(adminStatus('DISABLED', 'ACCEPTED')).toBe('INACTIVE');
    expect(adminStatus('SUSPENDED', 'SENT')).toBe('INACTIVE');
  });
});

describe('admin account actions', () => {
  it('offers reset to active accounts and resend to pending ones', () => {
    expect(adminActions(base)).toEqual(['EDIT', 'CHANGE_ROLE', 'DEACTIVATE', 'RESET_PASSWORD']);
    expect(adminActions({ ...base, emailResetEnabled: false })).not.toContain('RESET_PASSWORD');
    expect(
      adminActions({ ...base, status: 'INVITATION_PENDING', canResendInvitation: true }),
    ).toEqual(['EDIT', 'CHANGE_ROLE', 'DEACTIVATE', 'RESEND_INVITATION']);
    expect(adminActions({ ...base, status: 'INVITATION_PENDING' })).not.toContain(
      'RESEND_INVITATION',
    );
    expect(adminActions({ ...base, status: 'INACTIVE' })).toEqual([
      'EDIT',
      'CHANGE_ROLE',
      'REACTIVATE',
    ]);
  });

  it('never offers to deactivate or demote the last Organization Admin who can sign in', () => {
    const last = {
      ...base,
      role: 'ORGANIZATION_ADMIN' as const,
      lastSignInOrganizationAdmin: true,
    };
    expect(adminActions(last)).toEqual(['EDIT', 'RESET_PASSWORD']);
    // The flag only protects Organization Admins.
    expect(adminActions({ ...base, lastSignInOrganizationAdmin: true })).toContain('DEACTIVATE');
  });

  it('knows which changes can remove an Organization Admin who can sign in', () => {
    expect(removesSignInOrganizationAdmin({ role: 'ORGANIZATION_ADMIN', status: 'ACTIVE' })).toBe(
      true,
    );
    expect(
      removesSignInOrganizationAdmin({ role: 'ORGANIZATION_ADMIN', status: 'INVITATION_PENDING' }),
    ).toBe(false);
    expect(removesSignInOrganizationAdmin({ role: 'PORTAL_ADMIN', status: 'ACTIVE' })).toBe(false);
    expect(organizationAdminsLockKey('org-1')).toBe('organization-admins:org-1');
  });
});
