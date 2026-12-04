import { type AdminRole, type AdminStatus, type AdminUser } from '@/types/admin-users';
import { type AuditEntry } from '@/types/school-admins';

/** Plain-language explanations of what the backend reports. */

export const ROLE_LABEL: Readonly<Record<AdminRole, string>> = {
  PORTAL_ADMIN: 'Portal Admin',
  ORGANIZATION_ADMIN: 'Organization Admin',
};

export const ROLE_DESCRIPTION: Readonly<Record<AdminRole, string>> = {
  PORTAL_ADMIN: 'Runs day-to-day portal operations: schools, students, exams and results.',
  ORGANIZATION_ADMIN:
    'Everything a Portal Admin can do, plus revenue, organization settings and administrator accounts.',
};

export const STATUS_LABEL: Readonly<Record<AdminStatus, string>> = {
  ACTIVE: 'Active',
  INVITATION_PENDING: 'Invitation pending',
  INACTIVE: 'Inactive',
};

export const STATUS_TEXT: Readonly<Record<AdminStatus, string>> = {
  ACTIVE: 'Can sign in.',
  INVITATION_PENDING: 'Cannot sign in yet: the invitation has not been accepted.',
  INACTIVE: 'Cannot sign in: the account is deactivated.',
};

export const LAST_ADMIN_TEXT =
  'This is the only Organization Admin who can sign in. Invite another Organization Admin and wait until they accept before deactivating this account or changing its role.';

export const LAST_ADMIN_ERROR =
  'The organization must keep at least one Organization Admin who can sign in. Invite another Organization Admin first.';

export function who(account: Pick<AdminUser, 'name' | 'email'>): string {
  return account.name ?? account.email;
}

const ACTION_TEXT: Readonly<Record<string, string>> = {
  'admin-users.account.invited': 'Invited',
  'admin-users.account.updated': 'Details changed',
  'admin-users.role.changed': 'Role changed',
  'admin-users.account.deactivated': 'Account deactivated',
  'admin-users.account.reactivated': 'Account reactivated',
  'admin-users.password-reset.requested': 'Password reset email requested',
  'admin-users.invitation.sent': 'Invitation sent',
  'admin-users.invitation.failed': 'Invitation email failed',
  'admin-users.invitation.resend-requested': 'Invitation re-sent',
  'admin-users.request.rejected': 'Request refused',
  'auth.invitation.accepted': 'Invitation accepted',
  'auth.invitation.accept-failed': 'Invitation link refused',
  'auth.password.reset': 'Password reset',
  'auth.password.changed': 'Password changed',
};

const FIELD_TEXT: Readonly<Record<string, string>> = {
  name: 'name',
  email: 'email',
  mobile: 'contact number',
  role: 'role',
};

const roleText = (value: unknown) =>
  typeof value === 'string' && value in ROLE_LABEL ? ROLE_LABEL[value as AdminRole] : String(value);

export function describeEntry(entry: AuditEntry): { title: string; detail: string | null } {
  const title = ACTION_TEXT[entry.action] ?? entry.action;
  const parts: string[] = [];
  const { changed, reason, sessionsRevoked, result, fromRole, toRole, role, attempted, self } =
    entry.details;
  if (fromRole !== undefined && toRole !== undefined) {
    parts.push(`${roleText(fromRole)} → ${roleText(toRole)}`);
  } else if (role !== undefined && entry.action === 'admin-users.account.invited') {
    parts.push(`As ${roleText(role)}`);
  }
  if (Array.isArray(changed)) {
    parts.push(
      `Changed: ${changed.map((field) => FIELD_TEXT[String(field)] ?? String(field)).join(', ')}`,
    );
  }
  if (typeof attempted === 'string') parts.push(`Tried to ${attempted.replace(/-/g, ' ')}`);
  if (typeof reason === 'string' && reason !== '') parts.push(`Reason: ${reason}`);
  if (typeof sessionsRevoked === 'number' && sessionsRevoked > 0) {
    parts.push(`${String(sessionsRevoked)} session(s) ended`);
  }
  if (self === true) parts.push('Own account');
  if (typeof result === 'string' && result !== 'SENT')
    parts.push(`Result: ${result.toLowerCase()}`);
  if (entry.outcome !== 'success') parts.push('Not successful');
  return { title, detail: parts.length > 0 ? parts.join(' · ') : null };
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}
