/**
 * Rules of the student dashboard (R18). Pure functions, unit-tested without a database. The
 * exam-start endpoint (a later ticket) must call `evaluateExamEligibility` again: the dashboard
 * only reports the answer, it never grants the start.
 */

export type WindowStatus = 'NOT_OPEN' | 'OPEN' | 'CLOSED';

export interface ExamWindow {
  readonly status: WindowStatus;
  /** Seconds from `now` until the window opens; set only while NOT_OPEN. */
  readonly startsInSeconds: number | null;
  /** Seconds from `now` until the window closes; set only while OPEN. */
  readonly endsInSeconds: number | null;
}

const seconds = (from: Date, to: Date) =>
  Math.max(0, Math.ceil((to.getTime() - from.getTime()) / 1000));

/** The window is [startsAt, endsAt): open at the start instant, closed at the end instant. */
export function examWindow(now: Date, startsAt: Date, endsAt: Date): ExamWindow {
  if (now < startsAt) {
    return { status: 'NOT_OPEN', startsInSeconds: seconds(now, startsAt), endsInSeconds: null };
  }
  if (now < endsAt) {
    return { status: 'OPEN', startsInSeconds: null, endsInSeconds: seconds(now, endsAt) };
  }
  return { status: 'CLOSED', startsInSeconds: null, endsInSeconds: null };
}

export type StartBlockedReason =
  | 'EXAM_NOT_PUBLISHED'
  | 'ACCOUNT_INACTIVE'
  | 'NOT_REGISTERED'
  | 'PAYMENT_PENDING'
  | 'WINDOW_NOT_OPEN'
  | 'WINDOW_CLOSED'
  | 'ATTEMPTS_EXHAUSTED';

export interface EligibilityInput {
  readonly examStatus: string;
  readonly accountStatus: string;
  /** The student's registration for this exam, or null. */
  readonly registrationStatus: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' | null;
  readonly window: WindowStatus;
  readonly maxAttempts: number;
  /** Attempts that ended (submitted, auto-submitted, abandoned, disqualified). */
  readonly finishedAttempts: number;
  readonly hasInProgressAttempt: boolean;
}

export type Eligibility =
  | { readonly canStart: true; readonly blockedReason: null }
  | { readonly canStart: false; readonly blockedReason: StartBlockedReason };

/** First failing rule wins, so the reason shown is the one the student must fix first. */
export function evaluateExamEligibility(input: EligibilityInput): Eligibility {
  const blocked = (blockedReason: StartBlockedReason) => ({
    canStart: false as const,
    blockedReason,
  });
  if (input.examStatus !== 'PUBLISHED') return blocked('EXAM_NOT_PUBLISHED');
  if (input.accountStatus !== 'ACTIVE') return blocked('ACCOUNT_INACTIVE');
  if (input.registrationStatus === null || input.registrationStatus === 'CANCELLED') {
    return blocked('NOT_REGISTERED');
  }
  if (input.registrationStatus === 'PENDING_PAYMENT') return blocked('PAYMENT_PENDING');
  if (input.window === 'NOT_OPEN') return blocked('WINDOW_NOT_OPEN');
  if (input.window === 'CLOSED') return blocked('WINDOW_CLOSED');
  // A sitting already in progress can be resumed; a new one needs an attempt left.
  if (!input.hasInProgressAttempt && input.finishedAttempts >= input.maxAttempts) {
    return blocked('ATTEMPTS_EXHAUSTED');
  }
  return { canStart: true, blockedReason: null };
}

export function practiceUsage(usedToday: number, dailyLimit: number) {
  const used = Math.max(0, usedToday);
  return { usedToday: used, dailyLimit, remainingToday: Math.max(0, dailyLimit - used) };
}

export type QualificationStatus = 'QUALIFIED' | 'NOT_QUALIFIED' | 'PENDING';

/** Qualification is the outcome of the latest published result for the level; never a mark rule. */
export function qualificationFromOutcome(
  outcome: 'PASS' | 'FAIL' | 'DISQUALIFIED' | null,
): QualificationStatus {
  if (outcome === 'PASS') return 'QUALIFIED';
  if (outcome === 'FAIL' || outcome === 'DISQUALIFIED') return 'NOT_QUALIFIED';
  return 'PENDING';
}

export type PaymentDisplayStatus =
  'NOT_APPLICABLE' | 'PENDING' | 'PROCESSING' | 'PAID' | 'FAILED' | 'REFUNDED';

/** The registration-fee state the student sees. `paymentStatus` is the latest `payments.status`. */
export function paymentDisplayStatus(
  paymentStatus: string | null,
  accountStatus: string,
): PaymentDisplayStatus {
  switch (paymentStatus) {
    case 'SUCCEEDED':
    case 'PARTIALLY_REFUNDED':
      return 'PAID';
    case 'REFUNDED':
      return 'REFUNDED';
    case 'FAILED':
    case 'CANCELLED':
      return 'FAILED';
    case 'PENDING':
      return 'PROCESSING';
    case 'CREATED':
      return 'PENDING';
    default:
      return accountStatus === 'PENDING_PAYMENT' ? 'PENDING' : 'NOT_APPLICABLE';
  }
}

/** Pay Now is offered only while the account still waits for the fee and the fee is payable. */
export function canPayNow(accountStatus: string, display: PaymentDisplayStatus): boolean {
  return accountStatus === 'PENDING_PAYMENT' && (display === 'PENDING' || display === 'FAILED');
}
