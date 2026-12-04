import { type AuditHistory, type PasswordResetTriggerResult } from './school-admins';
import { type Invitation } from './schools';

/**
 * Portal Admin and Organization Admin account management for Organization Admins
 * (oes-backend ADR 0017, `/api/v1/admin-users`).
 */

export type AdminRole = 'PORTAL_ADMIN' | 'ORGANIZATION_ADMIN';

/** ACTIVE can sign in; INVITATION_PENDING has not accepted yet; INACTIVE is deactivated. */
export type AdminStatus = 'ACTIVE' | 'INVITATION_PENDING' | 'INACTIVE';

export type AdminAction =
  | 'EDIT'
  | 'CHANGE_ROLE'
  | 'DEACTIVATE'
  | 'REACTIVATE'
  | 'RESET_PASSWORD'
  | 'RESEND_INVITATION';

export interface AdminUser {
  id: string;
  name: string | null;
  email: string;
  mobile: string;
  role: AdminRole;
  status: AdminStatus;
  invitation: Invitation | null;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  /** The signed-in admin's own account. */
  isSelf: boolean;
  /** The only Organization Admin who can sign in: cannot be deactivated or demoted. */
  lastActiveOrganizationAdmin: boolean;
  /** Email and mobile can be corrected only until the invitation is accepted. */
  contactEditable: boolean;
  allowedActions: AdminAction[];
}

export type AdminSortField = 'name' | 'email' | 'role' | 'createdAt' | 'updatedAt';

export interface AdminUserListQuery {
  q: string;
  role: AdminRole | null;
  status: AdminStatus | null;
  page: number;
  pageSize: number;
  sort: { field: AdminSortField; direction: 'asc' | 'desc' };
}

export interface AdminUserPage {
  items: AdminUser[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

export interface AdminUserInput {
  name: string;
  email: string;
  mobile: string;
  role: AdminRole;
}

export type AdminUserUpdate = Partial<AdminUserInput> & { reason?: string };

export interface AdminStatusChangeResult {
  account: AdminUser;
  changed: boolean;
  sessionsRevoked: number;
}

export type { AuditHistory, PasswordResetTriggerResult };
