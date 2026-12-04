import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  text,
} from '@/services/api/response-narrowing';
import { readInvitation } from '@/services/schools/school-parsers';
import {
  type AdminAction,
  type AdminRole,
  type AdminStatus,
  type AdminStatusChangeResult,
  type AdminUser,
  type AdminUserPage,
} from '@/types/admin-users';

export const ADMIN_ROLES: readonly AdminRole[] = ['PORTAL_ADMIN', 'ORGANIZATION_ADMIN'];
export const ADMIN_STATUSES: readonly AdminStatus[] = ['ACTIVE', 'INVITATION_PENDING', 'INACTIVE'];
const ACTIONS: readonly AdminAction[] = [
  'EDIT',
  'CHANGE_ROLE',
  'DEACTIVATE',
  'REACTIVATE',
  'RESET_PASSWORD',
  'RESEND_INVITATION',
];

function account(value: unknown): AdminUser {
  const raw = record(value);
  return {
    id: text(raw.id),
    name: nullableText(raw.name),
    email: text(raw.email),
    mobile: text(raw.mobile),
    role: oneOf(raw.role, ADMIN_ROLES),
    status: oneOf(raw.status, ADMIN_STATUSES),
    invitation: readInvitation(raw.invitation),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
    lastLoginAt: nullableText(raw.lastLoginAt),
    isSelf: bool(raw.isSelf),
    lastActiveOrganizationAdmin: bool(raw.lastActiveOrganizationAdmin),
    contactEditable: bool(raw.contactEditable),
    // Unknown actions are ignored: the UI only offers actions it knows how to perform.
    allowedActions: list(raw.allowedActions).filter((action): action is AdminAction =>
      ACTIONS.includes(action as AdminAction),
    ),
  };
}

export function parseAdminUser(payload: unknown): AdminUser {
  return parseEnvelope(payload, 'administrator', account);
}

export function parseAdminUserPage(payload: unknown): AdminUserPage {
  return parseEnvelope(payload, 'administrator list', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(account), page: pageMeta(raw.page) };
  });
}

export function parseInviteResult(payload: unknown): { account: AdminUser; replayed: boolean } {
  return parseEnvelope(payload, 'administrator invitation', (data) => {
    const raw = record(data);
    return { account: account(raw.account), replayed: bool(raw.replayed) };
  });
}

export function parseAdminStatusChange(payload: unknown): AdminStatusChangeResult {
  return parseEnvelope(payload, 'status change', (data) => {
    const raw = record(data);
    return {
      account: account(raw.account),
      changed: bool(raw.changed),
      sessionsRevoked: count(raw.sessionsRevoked),
    };
  });
}
