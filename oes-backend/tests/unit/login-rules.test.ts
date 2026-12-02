import { describe, expect, it } from 'vitest';

import {
  canSignIn,
  primaryRole,
  supportedRoles,
  tenantFor,
} from '../../src/modules/auth/access.js';
import { parseLoginIdentifier } from '../../src/modules/auth/login-identifier.js';

describe('parseLoginIdentifier', () => {
  it('normalizes email, mobile and username the way they are stored', () => {
    expect(parseLoginIdentifier('  Asha@Example.COM ')).toEqual({
      type: 'email',
      value: 'asha@example.com',
    });
    expect(parseLoginIdentifier(' +91 98765-43210 ')).toEqual({
      type: 'mobile',
      value: '+919876543210',
    });
    expect(parseLoginIdentifier('Head.Teacher')).toEqual({
      type: 'username',
      value: 'head.teacher',
    });
  });

  it('rejects text that cannot be any identifier', () => {
    expect(parseLoginIdentifier('12345')).toBeNull(); // too few digits for a mobile
    expect(parseLoginIdentifier('ab')).toBeNull(); // too short for a username
    expect(parseLoginIdentifier("x' or 1=1 --")).toBeNull();
  });
});

describe('access rules', () => {
  it('keeps only known roles and picks the dashboard by precedence', () => {
    expect(supportedRoles(['STUDENT', 'SUPER_USER'])).toEqual(['STUDENT']);
    expect(primaryRole(supportedRoles(['STUDENT', 'SCHOOL_ADMIN']))).toBe('SCHOOL_ADMIN');
    expect(primaryRole([])).toBeNull();
  });

  it('lets students sign in while payment is pending, but admins only when active', () => {
    expect(canSignIn(['STUDENT'], 'PENDING_PAYMENT')).toBe(true);
    expect(canSignIn(['STUDENT'], 'SUSPENDED')).toBe(false);
    expect(canSignIn(['PORTAL_ADMIN'], 'PENDING_PAYMENT')).toBe(false);
    expect(canSignIn(['PORTAL_ADMIN'], 'ACTIVE')).toBe(true);
    expect(canSignIn(['ORGANIZATION_ADMIN'], 'DISABLED')).toBe(false);
  });

  it('scopes tenants by role and fails closed', () => {
    const user = { organization_id: 'org', school_id: 'school' };
    expect(tenantFor(user, ['ORGANIZATION_ADMIN'])).toEqual({
      organizationId: 'org',
      schoolId: null,
    });
    expect(tenantFor(user, ['SCHOOL_ADMIN'])).toEqual({
      organizationId: 'org',
      schoolId: 'school',
    });
    expect(tenantFor({ ...user, school_id: null }, ['SCHOOL_ADMIN'])).toBeUndefined();
    expect(tenantFor(user, ['STUDENT'])).toBeNull();
    expect(tenantFor(user, [])).toBeUndefined();
  });
});
