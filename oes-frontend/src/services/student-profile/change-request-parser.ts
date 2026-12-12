import {
  list,
  nullableText,
  oneOf,
  parseEnvelope,
  record,
  text,
} from '@/services/api/response-narrowing';
import {
  type ChangeableProfileField,
  type ProfileChange,
  type ProfileChangeRequest,
} from '@/types/student-profile';

/*
 * Strict parser for the student's own profile change requests (oes-backend
 * `ownChangeRequestSchema`). A missing or unknown required value is a broken response.
 */

const CHANGE_FIELDS: readonly ChangeableProfileField[] = ['dateOfBirth', 'grade', 'schoolId'];

function changeValue(value: unknown): string | number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return text(value);
}

function parseChange(value: unknown): ProfileChange {
  const raw = record(value);
  return {
    field: oneOf(raw.field, CHANGE_FIELDS),
    current: raw.current === null || raw.current === undefined ? null : changeValue(raw.current),
    requested: changeValue(raw.requested),
    currentLabel: nullableText(raw.currentLabel),
    requestedLabel: nullableText(raw.requestedLabel),
  };
}

function parseChangeRequest(value: unknown): ProfileChangeRequest {
  const raw = record(value);
  return {
    id: text(raw.id),
    changes: list(raw.changes).map(parseChange),
    studentNote: nullableText(raw.studentNote),
    status: oneOf(raw.status, ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const),
    createdAt: text(raw.createdAt),
    decidedAt: nullableText(raw.decidedAt),
    decisionReason: nullableText(raw.decisionReason),
  };
}

/** `GET /student/profile-change-requests`: `{ data: OwnProfileChangeRequest[] }`. */
export function parseChangeRequestList(payload: unknown): ProfileChangeRequest[] {
  return parseEnvelope(payload, 'profile change requests', (data) =>
    list(data).map(parseChangeRequest),
  );
}

/** `POST /student/profile-change-requests`: `{ data: OwnProfileChangeRequest }`. */
export function parseSubmittedChangeRequest(payload: unknown): ProfileChangeRequest {
  return parseEnvelope(payload, 'profile change request', parseChangeRequest);
}
