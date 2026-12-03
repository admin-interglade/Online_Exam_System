import { type AuditEntry, type SchoolAdminAccess } from '@/types/school-admins';

/** Plain-language explanations of what the backend reports. */

export const ACCESS_TEXT: Readonly<Record<SchoolAdminAccess, string>> = {
  CAN_SIGN_IN: 'Can sign in.',
  INVITATION_PENDING: 'Cannot sign in yet: the invitation has not been accepted.',
  SCHOOL_DEACTIVATED: 'Cannot sign in: the school is deactivated.',
  ACCOUNT_DEACTIVATED: 'Cannot sign in: the account is deactivated.',
};

const ACTION_TEXT: Readonly<Record<string, string>> = {
  'school-admins.account.created': 'Account created',
  'school-admins.account.updated': 'Details changed',
  'school-admins.account.deactivated': 'Account deactivated',
  'school-admins.account.reactivated': 'Account reactivated',
  'school-admins.password-reset.requested': 'Password reset email requested',
  'school-admins.invitation.sent': 'Invitation sent',
  'school-admins.invitation.failed': 'Invitation email failed',
  'school-admins.invitation.resend-requested': 'Invitation re-sent',
  'auth.invitation.accepted': 'Invitation accepted',
  'auth.invitation.accept-failed': 'Invitation link refused',
  'auth.password.reset': 'Password reset',
  'auth.password.changed': 'Password changed',
};

const FIELD_TEXT: Readonly<Record<string, string>> = {
  name: 'name',
  email: 'email',
  mobile: 'contact number',
  username: 'username',
  schoolId: 'school',
};

export function describeEntry(entry: AuditEntry): { title: string; detail: string | null } {
  const title = ACTION_TEXT[entry.action] ?? entry.action;
  const parts: string[] = [];
  const { changed, reason, sessionsRevoked, result } = entry.details;
  if (Array.isArray(changed)) {
    parts.push(
      `Changed: ${changed.map((field) => FIELD_TEXT[String(field)] ?? String(field)).join(', ')}`,
    );
  }
  if (typeof reason === 'string' && reason !== '') parts.push(`Reason: ${reason}`);
  if (typeof sessionsRevoked === 'number' && sessionsRevoked > 0) {
    parts.push(`${String(sessionsRevoked)} session(s) ended`);
  }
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
