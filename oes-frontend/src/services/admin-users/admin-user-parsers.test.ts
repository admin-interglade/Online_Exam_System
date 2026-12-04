import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseAdminStatusChange,
  parseAdminUserPage,
  parseInviteResult,
} from './admin-user-parsers';
import { listParams } from './admin-user-service';

const ADMIN = {
  id: '44444444-4444-4444-8444-444444444444',
  name: 'Priya Nair',
  email: 'priya@example.com',
  mobile: '+919876543210',
  role: 'ORGANIZATION_ADMIN',
  status: 'ACTIVE',
  invitation: null,
  createdAt: '2026-12-01T06:00:00.000Z',
  updatedAt: '2026-12-02T06:00:00.000Z',
  lastLoginAt: null,
  isSelf: true,
  lastActiveOrganizationAdmin: true,
  contactEditable: false,
  allowedActions: ['EDIT', 'RESET_PASSWORD', 'SOMETHING_NEW'],
};

describe('admin user parsers', () => {
  it('reads a page and ignores actions the UI does not know', () => {
    const page = parseAdminUserPage({
      data: { items: [ADMIN], page: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 } },
    });
    expect(page.items[0]).toMatchObject({
      role: 'ORGANIZATION_ADMIN',
      isSelf: true,
      lastActiveOrganizationAdmin: true,
      contactEditable: false,
      allowedActions: ['EDIT', 'RESET_PASSWORD'],
    });
    expect(page.page.totalItems).toBe(1);
  });

  it('reads invite and status change results', () => {
    expect(parseInviteResult({ data: { account: ADMIN, replayed: true } }).replayed).toBe(true);
    const change = parseAdminStatusChange({
      data: {
        account: { ...ADMIN, status: 'INACTIVE', allowedActions: ['EDIT', 'REACTIVATE'] },
        changed: true,
        sessionsRevoked: 2,
      },
    });
    expect(change).toMatchObject({ changed: true, sessionsRevoked: 2 });
    expect(change.account.status).toBe('INACTIVE');
  });

  it('rejects an unknown role or status instead of guessing', () => {
    expect(() =>
      parseAdminUserPage({ data: { items: [{ ...ADMIN, role: 'SCHOOL_ADMIN' }], page: {} } }),
    ).toThrow(ApiError);
    expect(() =>
      parseInviteResult({ data: { account: { ...ADMIN, status: 'DELETED' }, replayed: false } }),
    ).toThrow(ApiError);
  });

  it('sends only the filters that are set', () => {
    expect(
      listParams({
        q: '  priya ',
        role: 'PORTAL_ADMIN',
        status: null,
        page: 2,
        pageSize: 20,
        sort: { field: 'updatedAt', direction: 'desc' },
      }),
    ).toEqual({ q: 'priya', role: 'PORTAL_ADMIN', page: '2', pageSize: '20', sort: '-updatedAt' });
  });
});
