import { normalizeApiError } from '@/services/api/api-error';
import {
  type EligibilityStatus,
  GRANT_REASON_MAX,
  GRANT_REASON_MIN,
  type GrantInput,
} from '@/types/level-eligibility';

/** Pure logic of the admin eligibility screen (no React, no network). */

export type EligibilityAction = 'load' | 'grant' | 'revoke' | 'sync';

export interface EligibilityFailure {
  readonly title: string;
  readonly message: string;
  readonly issues: readonly string[];
  /** The list is out of date: read it again. */
  readonly reload: boolean;
}

/** Wording of every failure; backend text is never shown, only the codes the contract defines. */
export function describeEligibilityFailure(
  error: unknown,
  action: EligibilityAction,
): EligibilityFailure {
  const failure = normalizeApiError(error);
  const issues = failure.fieldErrors.map((entry) => entry.issue);
  switch (failure.code) {
    case 'ALREADY_ELIGIBLE':
      return {
        title: 'Already eligible',
        message:
          'This student already has an active eligibility for the exam. Nothing was changed.',
        issues: [],
        reload: true,
      };
    case 'STUDENT_NOT_FOUND':
      return {
        title: 'Student not found',
        message: 'No student with that id exists in your organization.',
        issues: [],
        reload: false,
      };
    case 'CATEGORY_MISMATCH':
    case 'NOT_ELIGIBLE':
      return {
        title: 'The student cannot be granted this exam',
        message: "The student's category does not match this exam.",
        issues: [],
        reload: false,
      };
    default:
      break;
  }
  switch (failure.kind) {
    case 'unauthorized':
      return {
        title: 'Your session has ended',
        message: 'Sign in again, then repeat this action.',
        issues: [],
        reload: false,
      };
    case 'forbidden':
      return {
        title: 'Not allowed',
        message: 'You do not have permission to do this.',
        issues: [],
        reload: false,
      };
    case 'notFound':
      return {
        title: action === 'revoke' ? 'Eligibility not found' : 'Not found',
        message:
          action === 'revoke'
            ? 'This eligibility no longer exists. The list was refreshed.'
            : 'This exam or student does not exist in your organization.',
        issues: [],
        reload: true,
      };
    case 'conflict':
      return {
        title: action === 'revoke' ? 'It cannot be revoked' : 'The eligibility changed',
        message:
          action === 'revoke'
            ? 'This eligibility was already used by an attempt, so it cannot be withdrawn.'
            : 'Its state no longer allows this. The latest list was loaded: try again.',
        issues,
        reload: true,
      };
    case 'validation':
      return {
        title: 'Check the entries',
        message: 'The server did not accept the values. Review them and try again.',
        issues,
        reload: false,
      };
    case 'network':
    case 'timeout':
      return {
        title: 'No connection',
        message: 'We could not reach the server. Check your connection and try again.',
        issues: [],
        reload: false,
      };
    default:
      return {
        title: action === 'load' ? "We couldn't load the eligibility list" : 'That did not work',
        message: 'Something went wrong on our side. Please try again later.',
        issues: [],
        reload: false,
      };
  }
}

export const STATUS_TEXT: Readonly<
  Record<
    EligibilityStatus,
    { label: string; tone: 'success' | 'info' | 'warning' | 'neutral' | 'error' }
  >
> = {
  ELIGIBLE: { label: 'Eligible', tone: 'success' },
  PENDING: { label: 'On hold', tone: 'warning' },
  NOT_ELIGIBLE: { label: 'Withdrawn', tone: 'error' },
  EXPIRED: { label: 'Expired', tone: 'neutral' },
  USED: { label: 'Used', tone: 'info' },
};

export const STATUS_OPTIONS = (Object.keys(STATUS_TEXT) as EligibilityStatus[]).map((status) => ({
  value: status,
  label: STATUS_TEXT[status].label,
}));

export const ORIGIN_TEXT = {
  QUALIFICATION: 'Qualified',
  ADMIN: 'Granted by an administrator',
} as const;

export const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;

export function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    date,
  );
}

export function syncMessage(created: number, alreadyEligible: number): string {
  if (created === 0) {
    return alreadyEligible > 0
      ? `Nobody new to add: ${String(alreadyEligible)} students were already eligible.`
      : 'Nobody new to add: no qualified students were found.';
  }
  return `${String(created)} ${created === 1 ? 'student was' : 'students were'} made eligible.`;
}

/* ---------- Grant / revoke forms ---------- */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const looksLikeStudentId = (value: string): boolean => UUID.test(value.trim());

export interface GrantValues {
  readonly studentId: string;
  readonly reason: string;
  /** "YYYY-MM-DD" or null. */
  readonly expiryDate: string | null;
}

export type GrantErrors = Partial<Record<'studentId' | 'reason' | 'expiryDate', string>>;

export const initialGrant: GrantValues = { studentId: '', reason: '', expiryDate: null };

export function validateGrant(values: GrantValues, now: Date = new Date()): GrantErrors {
  const errors: GrantErrors = {};
  if (!looksLikeStudentId(values.studentId))
    errors.studentId = 'Choose a student from the results.';
  const reason = values.reason.trim();
  if (reason.length < GRANT_REASON_MIN) {
    errors.reason = `Give a reason of at least ${String(GRANT_REASON_MIN)} characters.`;
  } else if (reason.length > GRANT_REASON_MAX) {
    errors.reason = `Keep the reason within ${String(GRANT_REASON_MAX)} characters.`;
  }
  if (values.expiryDate !== null) {
    const end = endOfLocalDay(values.expiryDate);
    if (end === null) errors.expiryDate = 'Enter a valid date.';
    else if (end.getTime() <= now.getTime())
      errors.expiryDate = 'The expiry must be in the future.';
  }
  return errors;
}

function endOfLocalDay(date: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const result = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59);
  return Number.isNaN(result.getTime()) ? null : result;
}

export function toGrantInput(values: GrantValues): GrantInput {
  const end = values.expiryDate === null ? null : endOfLocalDay(values.expiryDate);
  return {
    studentId: values.studentId.trim(),
    reason: values.reason.trim(),
    expiresAt: end ? end.toISOString() : null,
  };
}

export function validateRevokeReason(reason: string): string | undefined {
  const trimmed = reason.trim();
  if (trimmed.length < GRANT_REASON_MIN) {
    return `Give a reason of at least ${String(GRANT_REASON_MIN)} characters.`;
  }
  if (trimmed.length > GRANT_REASON_MAX) {
    return `Keep the reason within ${String(GRANT_REASON_MAX)} characters.`;
  }
  return undefined;
}
