import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type AdminUser } from '@/types/admin-users';

import {
  adminServerErrors,
  changedInput,
  saveFailure,
  valuesFromAccount,
} from './account-form-model';
import { LAST_ADMIN_ERROR } from './account-labels';

const ACCOUNT: AdminUser = {
  id: 'a-1',
  name: 'Priya Nair',
  email: 'priya@example.com',
  mobile: '+919876543210',
  role: 'PORTAL_ADMIN',
  status: 'ACTIVE',
  invitation: null,
  createdAt: '2026-12-01T06:00:00.000Z',
  updatedAt: '2026-12-01T06:00:00.000Z',
  lastLoginAt: null,
  isSelf: false,
  lastActiveOrganizationAdmin: false,
  contactEditable: false,
  allowedActions: ['EDIT', 'CHANGE_ROLE', 'DEACTIVATE'],
};

describe('admin user form model', () => {
  it('sends only changed fields, never locked contact details, and a reason only with a change', () => {
    const values = valuesFromAccount(ACCOUNT);
    expect(changedInput({ ...values, reason: 'just because' }, ACCOUNT)).toEqual({});
    expect(
      changedInput(
        { ...values, email: 'other@example.com', role: 'ORGANIZATION_ADMIN', reason: ' promoted ' },
        ACCOUNT,
      ),
    ).toEqual({ role: 'ORGANIZATION_ADMIN', reason: 'promoted' });
    expect(
      changedInput(
        { ...values, email: 'Other@Example.com ' },
        { ...ACCOUNT, contactEditable: true },
      ),
    ).toEqual({ email: 'other@example.com' });
  });

  it('explains the last Organization Admin rule and duplicate details', () => {
    const lastAdmin = new ApiError('conflict', { status: 409, code: 'LAST_ORGANIZATION_ADMIN' });
    expect(saveFailure(lastAdmin)).toBe(LAST_ADMIN_ERROR);
    expect(adminServerErrors(lastAdmin)).toEqual({ role: LAST_ADMIN_ERROR });
    const duplicate = new ApiError('conflict', {
      status: 409,
      code: 'ACCOUNT_ALREADY_EXISTS',
      fieldErrors: [{ field: 'mobile', issue: 'An account already uses this mobile number.' }],
    });
    expect(adminServerErrors(duplicate)).toEqual({
      mobile: 'An account already uses this mobile number.',
    });
  });
});
