import { ROLES } from '../../common/constants/roles.js';

import type { InvitationStoredStatus } from './auth.tables.js';
import type { AccountStatus } from './registration.rules.js';

/**
 * Rules for central administrator accounts (Portal Admins and Organization Admins) managed by
 * Organization Admins (ADR 0017). Pure functions; the service applies them.
 */

export const ADMIN_ROLES = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

/**
 * - ACTIVE: can sign in (account active, password set by accepting the invitation, or an account
 *   created before invitations existed).
 * - INVITATION_PENDING: account active but the invitation has not been accepted yet.
 * - INACTIVE: deactivated (stored `DISABLED`; `SUSPENDED` is shown the same).
 */
export const ADMIN_STATUSES = ['ACTIVE', 'INVITATION_PENDING', 'INACTIVE'] as const;
export type AdminStatus = (typeof ADMIN_STATUSES)[number];

export const ADMIN_ACTIONS = [
  'EDIT',
  'CHANGE_ROLE',
  'DEACTIVATE',
  'REACTIVATE',
  'RESET_PASSWORD',
  'RESEND_INVITATION',
] as const;
export type AdminAction = (typeof ADMIN_ACTIONS)[number];

export const ADMIN_SORT_FIELDS = ['name', 'email', 'role', 'createdAt', 'updatedAt'] as const;
export type AdminSortField = (typeof ADMIN_SORT_FIELDS)[number];

export const INACTIVE_ACCOUNT_STATUSES: readonly AccountStatus[] = ['DISABLED', 'SUSPENDED'];

export function adminStatus(
  accountStatus: AccountStatus,
  invitationStatus: InvitationStoredStatus | null,
): AdminStatus {
  if (accountStatus !== 'ACTIVE') return 'INACTIVE';
  if (invitationStatus !== null && invitationStatus !== 'ACCEPTED') return 'INVITATION_PENDING';
  return 'ACTIVE';
}

export interface ActionContext {
  readonly status: AdminStatus;
  readonly role: AdminRole;
  /** This account is the only Organization Admin of the organization who can sign in. */
  readonly lastSignInOrganizationAdmin: boolean;
  /** The invitation can be sent again now (not accepted, cooldown over). */
  readonly canResendInvitation: boolean;
  /** Password reset by email is enabled in this deployment. */
  readonly emailResetEnabled: boolean;
}

/**
 * What the caller may do now. The backend enforces every rule again; this only lets the screen
 * offer the right buttons. Deactivating or demoting the last Organization Admin who can sign in
 * is never offered (and is refused with `LAST_ORGANIZATION_ADMIN`).
 */
export function adminActions(context: ActionContext): AdminAction[] {
  const actions: AdminAction[] = ['EDIT'];
  const protectedAdmin =
    context.role === ROLES.ORGANIZATION_ADMIN && context.lastSignInOrganizationAdmin;
  if (!protectedAdmin) actions.push('CHANGE_ROLE');
  if (context.status === 'INACTIVE') {
    actions.push('REACTIVATE');
  } else if (!protectedAdmin) {
    actions.push('DEACTIVATE');
  }
  if (context.status === 'ACTIVE' && context.emailResetEnabled) actions.push('RESET_PASSWORD');
  if (context.status === 'INVITATION_PENDING' && context.canResendInvitation) {
    actions.push('RESEND_INVITATION');
  }
  return actions;
}

/** Whether removing `role`/status from this account could leave the organization without one. */
export function removesSignInOrganizationAdmin(current: {
  role: AdminRole;
  status: AdminStatus;
}): boolean {
  return current.role === ROLES.ORGANIZATION_ADMIN && current.status === 'ACTIVE';
}

/** The advisory lock key serializing changes to an organization's Organization Admins. */
export function organizationAdminsLockKey(organizationId: string): string {
  return `organization-admins:${organizationId}`;
}
