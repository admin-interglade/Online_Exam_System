import type { EligibilityStatus } from './level-eligibility.tables.js';

/**
 * Pure rules of next-level eligibility (docs/level-eligibility-api.md): the derived status, the
 * state of the target exam and the reasons the invitation endpoint gives. No database, no HTTP.
 */

/** `EXPIRED` is derived: a stored ELIGIBLE row whose `expires_at` has passed. */
export function derivedStatus(
  row: { readonly status: EligibilityStatus; readonly expiresAt: Date | null },
  now: Date,
): EligibilityStatus {
  if (row.status === 'ELIGIBLE' && row.expiresAt && row.expiresAt.getTime() <= now.getTime()) {
    return 'EXPIRED';
  }
  return row.status;
}

/** Whether the eligibility lets the student through the level check (used ones did qualify). */
export function grantsAccess(status: EligibilityStatus): boolean {
  return status === 'ELIGIBLE' || status === 'USED';
}

export type TargetExamState = 'SCHEDULED' | 'OPEN' | 'CLOSED' | 'CANCELLED';

/** The state of the target exam shown on the invitation: derived from status and window. */
export function targetExamState(
  exam: {
    readonly status: string;
    readonly startsAt: Date | null;
    readonly endsAt: Date | null;
  },
  now: Date,
): TargetExamState {
  if (exam.status === 'CANCELLED') return 'CANCELLED';
  if (exam.status !== 'PUBLISHED' && exam.status !== 'SCHEDULED') return 'CLOSED';
  if (exam.endsAt && exam.endsAt.getTime() <= now.getTime()) return 'CLOSED';
  if (exam.startsAt && exam.startsAt.getTime() > now.getTime()) return 'SCHEDULED';
  return 'OPEN';
}

export type InvitationReason =
  | 'LEVEL_1_NOT_QUALIFIED'
  | 'LEVEL_1_RESULT_PENDING'
  | 'NO_LEVEL_1_RESULT'
  | 'NO_EXAM_SCHEDULED'
  | 'ELIGIBILITY_EXPIRED'
  | 'ELIGIBILITY_REVOKED';

export const INVITATION_MESSAGES: Readonly<Record<InvitationReason, string>> = {
  LEVEL_1_NOT_QUALIFIED: 'Complete and pass the previous level to unlock this exam.',
  LEVEL_1_RESULT_PENDING: 'Your previous level result is not published yet.',
  NO_LEVEL_1_RESULT: 'You have not taken the previous level exam yet.',
  NO_EXAM_SCHEDULED: 'You are qualified. No exam for this level is scheduled yet.',
  ELIGIBILITY_EXPIRED: 'Your eligibility for this exam has expired.',
  ELIGIBILITY_REVOKED: 'Your eligibility for this exam was withdrawn. Please contact the organizer.',
};

/**
 * Why a student has no usable eligibility, from the facts: stored rows of that level, the
 * previous-level results and whether they hold a qualified, published source.
 */
export function invitationReason(input: {
  readonly rows: readonly { readonly status: EligibilityStatus }[];
  readonly hasQualifiedSource: boolean;
  readonly results: readonly { readonly status: string }[];
}): InvitationReason {
  if (input.rows.some((row) => row.status === 'EXPIRED')) return 'ELIGIBILITY_EXPIRED';
  if (input.rows.some((row) => row.status === 'NOT_ELIGIBLE')) return 'ELIGIBILITY_REVOKED';
  if (input.hasQualifiedSource) return 'NO_EXAM_SCHEDULED';
  if (input.results.length === 0) return 'NO_LEVEL_1_RESULT';
  if (input.results.some((result) => result.status === 'PUBLISHED')) {
    return 'LEVEL_1_NOT_QUALIFIED';
  }
  return 'LEVEL_1_RESULT_PENDING';
}

/** `level 2` style label for messages. */
export function levelLabel(sequence: number): string {
  return `Level ${String(sequence)}`;
}

/** The time window of an exam for notifications: "9:00 am to 12:00 pm". */
export function formatWindow(
  startsAt: Date | null,
  endsAt: Date | null,
  timeZone: string,
): string {
  if (!startsAt || !endsAt) return 'To be confirmed';
  const time = (date: Date) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  return `${time(startsAt)} to ${time(endsAt)}`;
}

/** The date of an exam for notifications: "15 November 2026". */
export function formatDay(date: Date | null, timeZone: string): string {
  if (!date) return 'A date to be confirmed';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}
