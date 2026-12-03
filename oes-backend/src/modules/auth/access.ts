import { isRole, type Role, ROLES } from '../../common/constants/roles.js';
import type { TenantRef } from '../../common/security/tenant.js';

import type { AccountStatus } from './registration.rules.js';

/**
 * Role-based access rules (OES-35). Pure functions, so they are unit-tested in isolation.
 * Roles and permissions always come from the database (`user_roles`, `role_permissions`);
 * nothing a client sends is ever used to decide them.
 */

/** When a user holds several roles, the first one here picks the dashboard and tenant scope. */
export const ROLE_PRECEDENCE: readonly Role[] = [
  ROLES.ORGANIZATION_ADMIN,
  ROLES.PORTAL_ADMIN,
  ROLES.SCHOOL_ADMIN,
  ROLES.STUDENT,
];

/** Only known role codes survive; anything else in the database is ignored (fails closed). */
export function supportedRoles(codes: readonly string[]): Role[] {
  return ROLE_PRECEDENCE.filter((role) => codes.includes(role) && isRole(role));
}

/** The dashboard to open after login: the highest-precedence role, or null without one. */
export function primaryRole(roles: readonly Role[]): Role | null {
  return ROLE_PRECEDENCE.find((role) => roles.includes(role)) ?? null;
}

/**
 * Which statuses may sign in. `schoolActive` is whether the account's school is active (only
 * consulted for School Admins; see `schoolActiveFor`). Students may sign in while their fee is pending (they need to
 * pay it). Admin accounts are provisioned, so they must be ACTIVE (decision OES-35 #4).
 */
export function canSignIn(
  roles: readonly Role[],
  status: AccountStatus,
  schoolActive = true,
): boolean {
  if (status === 'SUSPENDED' || status === 'DISABLED') return false;
  // A deactivated school revokes its School Admins' access (ADR 0008). Their account status is
  // untouched, so reactivating the school restores access. Students keep theirs.
  if (primaryRole(roles) === ROLES.SCHOOL_ADMIN && !schoolActive) return false;
  const isAdmin = roles.some((role) => role !== ROLES.STUDENT);
  // Remaining statuses: ACTIVE and PENDING_PAYMENT.
  return isAdmin ? status === 'ACTIVE' : true;
}

/**
 * Tenant scope for the principal, or `undefined` when the assignment is inconsistent (the
 * user then gets no access at all).
 *
 * - ORGANIZATION_ADMIN, PORTAL_ADMIN: the whole organization (PORTAL_ADMIN is
 *   organization-scoped until decision #5 says otherwise).
 * - SCHOOL_ADMIN: only their school; without a school the account is misconfigured.
 * - STUDENT: no tenant scope (`null`). Students act only on their own records (ownership
 *   checks), so `requireTenant` refuses them organization-wide data by default.
 */
export function tenantFor(
  user: { readonly organization_id: string; readonly school_id: string | null },
  roles: readonly Role[],
): TenantRef | null | undefined {
  const role = primaryRole(roles);
  if (role === ROLES.ORGANIZATION_ADMIN || role === ROLES.PORTAL_ADMIN) {
    return { organizationId: user.organization_id, schoolId: null };
  }
  if (role === ROLES.SCHOOL_ADMIN) {
    return user.school_id
      ? { organizationId: user.organization_id, schoolId: user.school_id }
      : undefined;
  }
  if (role === ROLES.STUDENT) return null;
  return undefined;
}
