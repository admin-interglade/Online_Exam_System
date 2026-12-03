import {
  bool,
  count,
  isRecord,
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
  type AuditEntry,
  type AuditHistory,
  type PasswordResetTriggerResult,
  type SchoolAdminAccess,
  type SchoolAdminAccount,
  type SchoolAdminAction,
  type SchoolAdminPage,
  type SchoolRef,
  type StatusChangeResult,
} from '@/types/school-admins';

const STATUSES = ['ACTIVE', 'DEACTIVATED'] as const;
const ACCESS: readonly SchoolAdminAccess[] = [
  'CAN_SIGN_IN',
  'INVITATION_PENDING',
  'SCHOOL_DEACTIVATED',
  'ACCOUNT_DEACTIVATED',
];
const ACTIONS: readonly SchoolAdminAction[] = [
  'EDIT',
  'DEACTIVATE',
  'REACTIVATE',
  'RESET_PASSWORD',
  'RESEND_INVITATION',
];

function schoolRef(value: unknown): SchoolRef | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    id: text(raw.id),
    name: text(raw.name),
    code: text(raw.code),
    status: oneOf(raw.status, STATUSES),
  };
}

function account(value: unknown): SchoolAdminAccount {
  const raw = record(value);
  return {
    id: text(raw.id),
    name: nullableText(raw.name),
    email: text(raw.email),
    mobile: text(raw.mobile),
    username: nullableText(raw.username),
    school: schoolRef(raw.school),
    status: oneOf(raw.status, STATUSES),
    access: oneOf(raw.access, ACCESS),
    invitation: readInvitation(raw.invitation),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
    lastLoginAt: nullableText(raw.lastLoginAt),
    // Unknown actions are ignored: the UI only offers actions it knows how to perform.
    allowedActions: list(raw.allowedActions).filter((action): action is SchoolAdminAction =>
      ACTIONS.includes(action as SchoolAdminAction),
    ),
  };
}

export function parseSchoolAdminAccount(payload: unknown): SchoolAdminAccount {
  return parseEnvelope(payload, 'School Admin', account);
}

export function parseSchoolAdminPage(payload: unknown): SchoolAdminPage {
  return parseEnvelope(payload, 'School Admin list', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(account), page: pageMeta(raw.page) };
  });
}

export function parseCreateResult(payload: unknown): {
  account: SchoolAdminAccount;
  replayed: boolean;
} {
  return parseEnvelope(payload, 'School Admin', (data) => {
    const raw = record(data);
    return { account: account(raw.account), replayed: bool(raw.replayed) };
  });
}

export function parseStatusChange(payload: unknown): StatusChangeResult {
  return parseEnvelope(payload, 'status change', (data) => {
    const raw = record(data);
    return {
      account: account(raw.account),
      changed: bool(raw.changed),
      sessionsRevoked: count(raw.sessionsRevoked),
    };
  });
}

export function parseResetTrigger(payload: unknown): PasswordResetTriggerResult {
  return parseEnvelope(payload, 'password reset', (data) => {
    const raw = record(data);
    return {
      status: oneOf(raw.status, ['SENT', 'FAILED'] as const),
      method: oneOf(raw.method, ['email'] as const),
      expiresAt: nullableText(raw.expiresAt),
    };
  });
}

function entry(value: unknown): AuditEntry {
  const raw = record(value);
  const actor = record(raw.actor);
  return {
    id: text(raw.id),
    occurredAt: text(raw.occurredAt),
    action: text(raw.action),
    outcome: text(raw.outcome),
    actor: { type: text(actor.type), id: nullableText(actor.id), name: nullableText(actor.name) },
    details: isRecord(raw.details) ? raw.details : {},
  };
}

export function parseAuditHistory(payload: unknown): AuditHistory {
  return parseEnvelope(payload, 'history', (data) => {
    const raw = record(data);
    return { available: bool(raw.available), entries: list(raw.entries).map(entry) };
  });
}
