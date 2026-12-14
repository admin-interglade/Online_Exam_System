/**
 * Level 1 re-attempt eligibility, re-registration, attempt history and the admin rules
 * (oes-backend docs/reattempt-api.md, frontend notes in docs/api-contracts/reattempt.md).
 * Eligibility, dates, fees and attempt numbers are decided by the server; nothing here is
 * computed in the browser.
 */

export const REASON_CODES = [
  'NO_PREVIOUS_ATTEMPT',
  'RESULT_NOT_PUBLISHED',
  'ALREADY_QUALIFIED',
  'ADMIN_APPROVAL_REQUIRED',
  'MAX_ATTEMPTS_REACHED',
  'ACTIVE_REGISTRATION_EXISTS',
  'COOLING_PERIOD_NOT_COMPLETED',
  'NO_ELIGIBLE_CYCLE',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

/** A reason this version of the app does not know: the server's message is still shown. */
export type ReattemptReason = ReasonCode | 'UNKNOWN';

export const RESULT_VALUES = ['QUALIFIED', 'NOT_QUALIFIED', 'DISQUALIFIED', 'PENDING'] as const;
export type AttemptResult = (typeof RESULT_VALUES)[number];

export const REGISTRATION_STATUSES = [
  'PENDING_PAYMENT',
  'REGISTERED',
  'CANCELLED',
  'PAYMENT_FAILED',
  'EXAM_COMPLETED',
] as const;
export type ReattemptRegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

export type ReattemptPaymentStatus = 'NOT_REQUIRED' | 'PENDING' | 'PAID' | 'FAILED';

export interface ReattemptFee {
  /** Decimal amount in the currency's main unit; 0 when free. */
  amount: number;
  currency: string;
  required: boolean;
  free: boolean;
}

export interface CoolingPeriod {
  requiredDays: number;
  completedDays: number;
  /** `YYYY-MM-DD` in the organization time zone; null when no cooling applies. */
  eligibleFrom: string | null;
}

export interface LastAttempt {
  attemptNumber: number;
  examName: string;
  /** Instant or `YYYY-MM-DD`, as the server sent it. */
  attemptDate: string | null;
  scorePercentage: number | null;
  result: AttemptResult | null;
}

export interface NextEligibleExam {
  examId: string;
  name: string;
  examDate: string | null;
  registrationOpensAt: string | null;
  registrationDeadline: string | null;
}

export interface ActiveRegistration {
  registrationId: string;
  status: ReattemptRegistrationStatus;
}

/** `GET /student/exams/level-1/reattempt-eligibility`. */
export interface ReattemptEligibility {
  eligible: boolean;
  reasonCode: ReattemptReason | null;
  /** The server's kind message for the reason; shown as is (it can carry a date). */
  message: string | null;
  previousAttempts: number;
  maxAttempts: number;
  remainingAttempts: number;
  coolingPeriod: CoolingPeriod | null;
  lastAttempt: LastAttempt | null;
  nextEligibleExam: NextEligibleExam | null;
  fee: ReattemptFee | null;
  activeRegistration: ActiveRegistration | null;
  ruleVersion: number | null;
}

/** One entry of `GET /student/exams/level-1/reattempt-cycles`. */
export interface ReattemptCycle {
  examId: string;
  name: string;
  examDate: string | null;
  startsAt: string | null;
  registrationOpensAt: string | null;
  registrationDeadline: string | null;
  registrationOpen: boolean;
  fee: ReattemptFee | null;
}

/** The order the existing checkout needs (same shape as the registration-fee order). */
export interface ReattemptPayment {
  paymentId: string;
  orderId: string | null;
  amount: number;
  currency: string;
  gatewayKey: string | null;
  checkoutRequired: boolean;
}

/** `POST /reattempt/register`. */
export interface ReattemptRegistration {
  registrationId: string;
  attemptNumber: number;
  examId: string;
  examName: string;
  paymentRequired: boolean;
  status: ReattemptRegistrationStatus;
  /** Present when a payment is due; a repeated call returns the same registration (200). */
  payment: ReattemptPayment | null;
}

/** `POST /reattempt/create-order`. */
export interface ReattemptOrder {
  registrationId: string;
  payment: ReattemptPayment;
}

/** `GET /reattempt/registration/:registrationId`. */
export interface ReattemptRegistrationStatusView {
  registrationId: string;
  examId: string;
  examName: string;
  attemptNumber: number;
  registrationType: 'INITIAL' | 'REATTEMPT';
  status: ReattemptRegistrationStatus;
  paymentStatus: ReattemptPaymentStatus;
  examAccess: boolean;
  amount: number | null;
  registeredAt: string | null;
}

export type AttemptHistoryStatus =
  'REGISTERED' | 'PENDING_PAYMENT' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

/** One row of `GET /student/exams/level-1/attempt-history`. */
export interface AttemptHistoryItem {
  attemptNumber: number;
  registrationId: string | null;
  examId: string;
  examName: string;
  attemptDate: string | null;
  attemptId: string | null;
  status: AttemptHistoryStatus;
  score: number | null;
  percentage: number | null;
  result: AttemptResult | null;
  resultPublished: boolean;
  rank: number | null;
}

/* ---------------------------- Admin rules ---------------------------- */

export type CycleMode = 'NEXT_CYCLE' | 'ANY_UPCOMING_CYCLE';
export type QuestionReusePolicy = 'EXCLUDE_PREVIOUSLY_SEEN' | 'ALLOW_REUSE';
export type ReuseFallback = 'STRICT_EXCLUSION' | 'ALLOW_LIMITED_REUSE';
export type RuleSource = 'DEFAULT' | 'LEVEL' | 'EXAM';

/** The editable fields of a rule (the PUT body, minus `examId`). */
export interface ReattemptRuleValues {
  maxAttempts: number;
  coolingPeriodDays: number;
  minimumGapDays: number;
  eligibilityCycleMode: CycleMode;
  reattemptFee: number;
  freeReattempt: boolean;
  questionReusePolicy: QuestionReusePolicy;
  reuseFallback: ReuseFallback;
  limitedReuseCount: number;
  autoEligibleAfterFail: boolean;
}

/** `RuleDto`. */
export interface ReattemptRule extends ReattemptRuleValues {
  ruleId: string | null;
  version: number | null;
  source: RuleSource;
  examId: string | null;
  effectiveFrom: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface ReattemptRuleInput extends ReattemptRuleValues {
  /** Omitted (undefined) for the default of every Level 1 exam. */
  examId?: string;
}

/** `PUT` answer: the active rule and whether a new version was written. */
export interface RuleSaveResult {
  rule: ReattemptRule;
  changed: boolean;
}
