import { type ExamEligibility } from '@/types/exam-eligibility';

/**
 * Next-level eligibility (oes-backend docs/level-eligibility-api.md). The server decides who is
 * eligible and when; the browser only shows it. Nothing here is specific to one level.
 */

/* ---------- Student: the invitation for a level ---------- */

export const NOT_ELIGIBLE_REASONS = [
  'LEVEL_1_NOT_QUALIFIED',
  'LEVEL_1_RESULT_PENDING',
  'NO_LEVEL_1_RESULT',
  'NO_EXAM_SCHEDULED',
  'ELIGIBILITY_EXPIRED',
  'ELIGIBILITY_REVOKED',
] as const;

/** A reason from a newer backend is kept as `OTHER` (generic wording) rather than failing. */
export type NotEligibleReason = (typeof NOT_ELIGIBLE_REASONS)[number] | 'OTHER';

export type InvitationExamStatus = 'SCHEDULED' | 'OPEN' | 'CLOSED' | 'CANCELLED';

export interface InvitationSlot {
  readonly slotId: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly label: string | null;
}

export type InvitationRegistrationStatus = 'CONFIRMED' | 'PENDING_PAYMENT' | 'CANCELLED';

export interface InvitationExam {
  readonly examId: string;
  readonly level: string;
  readonly levelName: string;
  readonly name: string;
  readonly status: InvitationExamStatus;
  readonly startAt: string;
  readonly endAt: string;
  readonly durationMinutes: number | null;
  readonly mode: 'ONLINE' | 'IN_PERSON';
  readonly slot: InvitationSlot | null;
  /** Decimal text such as "0.00"; shown as given, never computed with. */
  readonly feeAmount: string;
  readonly feeRequired: boolean;
  readonly feePaid: boolean;
  readonly registrationStatus: InvitationRegistrationStatus | null;
  readonly needsSlot: boolean;
}

export interface EligibleInvitation {
  readonly eligible: true;
  readonly status: string;
  readonly level: string;
  readonly levelName: string;
  readonly eligibilityId: string;
  readonly qualifiedAt: string | null;
  readonly expiresAt: string | null;
  readonly exam: InvitationExam;
  /** The exam start page's own eligibility result, so the checks render without a second call. */
  readonly eligibility: ExamEligibility | null;
}

export interface NotEligibleInvitation {
  readonly eligible: false;
  readonly reason: NotEligibleReason;
  readonly message: string | null;
}

export type LevelInvitation = EligibleInvitation | NotEligibleInvitation;

/* ---------- Admin: the eligibility list of one exam ---------- */

export const ELIGIBILITY_STATUSES = [
  'PENDING',
  'ELIGIBLE',
  'NOT_ELIGIBLE',
  'EXPIRED',
  'USED',
] as const;
export type EligibilityStatus = (typeof ELIGIBILITY_STATUSES)[number];

export type EligibilityOrigin = 'QUALIFICATION' | 'ADMIN';

export interface EligibilityItem {
  readonly eligibilityId: string;
  readonly studentId: string;
  readonly name: string;
  readonly email: string | null;
  readonly school: string | null;
  readonly status: EligibilityStatus;
  readonly origin: EligibilityOrigin;
  readonly sourceExam: string | null;
  readonly sourceAttemptId: string | null;
  readonly qualifiedAt: string | null;
  readonly expiresAt: string | null;
  readonly usedAttempts: number;
}

export interface EligibilityPage {
  readonly items: readonly EligibilityItem[];
  readonly page: {
    readonly page: number;
    readonly pageSize: number;
    readonly totalItems: number;
    readonly totalPages: number;
  };
}

export interface EligibilityQuery {
  readonly status: EligibilityStatus | null;
  readonly search: string;
  readonly page: number;
  readonly pageSize: number;
}

export const GRANT_REASON_MIN = 5;
export const GRANT_REASON_MAX = 500;

export interface GrantInput {
  readonly studentId: string;
  readonly reason: string;
  /** An ISO instant, or null for the default (the exam's end). */
  readonly expiresAt: string | null;
}

export interface SyncResult {
  readonly created: number;
  readonly alreadyEligible: number;
}
