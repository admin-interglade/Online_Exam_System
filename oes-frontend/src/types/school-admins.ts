import { type Invitation } from './schools';

/** School Admin account management (oes-backend ADR 0009, `/api/v1/school-admins`). */

export type SchoolAdminStatus = 'ACTIVE' | 'DEACTIVATED';

/** Whether the account can sign in now, and if not, why (decided by the backend). */
export type SchoolAdminAccess =
  'CAN_SIGN_IN' | 'INVITATION_PENDING' | 'SCHOOL_DEACTIVATED' | 'ACCOUNT_DEACTIVATED';

export type SchoolAdminAction =
  'EDIT' | 'DEACTIVATE' | 'REACTIVATE' | 'RESET_PASSWORD' | 'RESEND_INVITATION';

export interface SchoolRef {
  id: string;
  name: string;
  code: string;
  status: 'ACTIVE' | 'DEACTIVATED';
}

export interface SchoolAdminAccount {
  id: string;
  name: string | null;
  email: string;
  mobile: string;
  username: string | null;
  school: SchoolRef | null;
  status: SchoolAdminStatus;
  access: SchoolAdminAccess;
  invitation: Invitation | null;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  allowedActions: SchoolAdminAction[];
}

export type SchoolAdminSortField = 'name' | 'email' | 'updatedAt' | 'createdAt';

export interface SchoolAdminListQuery {
  q: string;
  schoolId: string | null;
  status: SchoolAdminStatus | null;
  page: number;
  pageSize: number;
  sort: { field: SchoolAdminSortField; direction: 'asc' | 'desc' };
}

export interface SchoolAdminPage {
  items: SchoolAdminAccount[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

export interface SchoolAdminInput {
  name: string;
  email: string;
  mobile: string;
  username: string | null;
  schoolId: string;
}

export interface StatusChangeResult {
  account: SchoolAdminAccount;
  changed: boolean;
  sessionsRevoked: number;
}

export interface PasswordResetTriggerResult {
  status: 'SENT' | 'FAILED';
  method: 'email';
  expiresAt: string | null;
}

export interface AuditEntry {
  id: string;
  occurredAt: string;
  action: string;
  outcome: string;
  actor: { type: string; id: string | null; name: string | null };
  details: Record<string, unknown>;
}

export interface AuditHistory {
  /** False when the deployment keeps the audit trail only in logs. */
  available: boolean;
  entries: AuditEntry[];
}
