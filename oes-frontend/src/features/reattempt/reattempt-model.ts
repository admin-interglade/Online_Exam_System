import {
  type ReattemptEligibility,
  type ReattemptReason,
  type ReattemptRegistration,
  type ReattemptRegistrationStatus,
  type ReattemptRegistrationStatusView,
} from '@/types/reattempt';
import { type Tone } from '@/types/ui';

/**
 * Display helpers only. Eligibility, dates, fees and attempt numbers all come from the server;
 * nothing here decides whether a student may register.
 */

/** Which supporting-copy block a server reason uses. */
export type NotEligibleKey =
  | 'COOLING_PERIOD_NOT_COMPLETED'
  | 'MAX_ATTEMPTS_REACHED'
  | 'ALREADY_QUALIFIED'
  | 'ADMIN_APPROVAL_REQUIRED'
  | 'NO_ELIGIBLE_CYCLE'
  | 'ACTIVE_REGISTRATION_EXISTS'
  | 'NO_PREVIOUS_ATTEMPT'
  | 'RESULT_NOT_PUBLISHED'
  | 'UNKNOWN';

export const notEligibleKey = (reason: ReattemptReason | null): NotEligibleKey =>
  reason ?? 'UNKNOWN';

/** True when the registration still needs the student to pay (or to try the payment again). */
export const needsPayment = (status: ReattemptRegistrationStatus): boolean =>
  status === 'PENDING_PAYMENT' || status === 'PAYMENT_FAILED';

export function registrationTone(status: ReattemptRegistrationStatus): Tone {
  switch (status) {
    case 'REGISTERED':
    case 'EXAM_COMPLETED':
      return 'success';
    case 'PENDING_PAYMENT':
      return 'info';
    case 'PAYMENT_FAILED':
      return 'warning';
    case 'CANCELLED':
      return 'neutral';
  }
}

/** What the registration panel shows: the status view, or the answer of the register call. */
export interface RegistrationSummary {
  registrationId: string;
  examId: string;
  examName: string;
  attemptNumber: number;
  status: ReattemptRegistrationStatus;
  examAccess: boolean;
}

export const summaryFromStatus = (view: ReattemptRegistrationStatusView): RegistrationSummary => ({
  registrationId: view.registrationId,
  examId: view.examId,
  examName: view.examName,
  attemptNumber: view.attemptNumber,
  status: view.status,
  examAccess: view.examAccess,
});

export const summaryFromRegistration = (view: ReattemptRegistration): RegistrationSummary => ({
  registrationId: view.registrationId,
  examId: view.examId,
  examName: view.examName,
  attemptNumber: view.attemptNumber,
  status: view.status,
  examAccess: false,
});

/** The exam the register button targets: the chosen cycle, else the server's next exam. */
export function targetExamId(
  eligibility: ReattemptEligibility,
  chosen: string | null,
): string | null {
  return chosen ?? eligibility.nextEligibleExam?.examId ?? null;
}

/** A fresh idempotency key; one per click-intent (reused for its retries by the flow hook). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
