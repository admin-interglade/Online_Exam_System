import { type ApiError } from '@/services/api/api-error';
import {
  type DocumentStatus,
  type IdCardRequirement,
  type IdentityStatus,
  type IdentityVerification,
} from '@/types/exam-identity';
import { type Tone } from '@/types/ui';

/**
 * Display rules of identity verification. Pure: the outcome, score and gate are always the
 * server's; these functions only choose words and tones for them.
 */

/** Text and tone per status. The label always carries the meaning (never the colour alone). */
export const STATUS_VIEW: Readonly<Record<IdentityStatus, { label: string; tone: Tone }>> = {
  PENDING: { label: 'Pending', tone: 'neutral' },
  IN_PROGRESS: { label: 'In progress', tone: 'info' },
  VERIFIED: { label: 'Verified', tone: 'success' },
  MISMATCH: { label: 'Mismatch — review required', tone: 'warning' },
  FAILED: { label: 'Failed — take it again', tone: 'error' },
  MANUAL_REVIEW: { label: 'Manual review required', tone: 'warning' },
};

/** A reviewer's decision replaces the automatic status in the badge. */
export function statusView(verification: IdentityVerification): { label: string; tone: Tone } {
  if (verification.reviewStatus === 'CLEARED') {
    return { label: 'Verified by a reviewer', tone: 'success' };
  }
  if (verification.reviewStatus === 'REJECTED') {
    return { label: 'Rejected by a reviewer', tone: 'error' };
  }
  return STATUS_VIEW[verification.status];
}

export const ID_CARD_LABEL: Readonly<Record<IdCardRequirement, string>> = {
  NOT_REQUIRED: 'Not required',
  OPTIONAL: 'Optional',
  REQUIRED: 'Required',
};

/** Capturing an ID card is evidence only: these labels never say "verified" for a capture. */
export const DOCUMENT_VIEW: Readonly<Record<DocumentStatus, { label: string; tone: Tone }>> = {
  NOT_SUBMITTED: { label: 'Not submitted', tone: 'neutral' },
  NOT_VERIFIED: { label: 'Received — not yet checked', tone: 'info' },
  VERIFIED: { label: 'Checked and accepted', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'error' },
};

/** "92%": the provider's score as the server returned it, for information only. */
export function scoreText(score: number): string {
  return `${String(Math.round(score * 100))}%`;
}

/** Whether the panel has anything to ask for this exam. */
export function asksForEvidence(verification: IdentityVerification): boolean {
  return verification.required || verification.policy.idCard !== 'NOT_REQUIRED';
}

/** What to tell the student when a selfie or ID card image was not accepted. */
export function submissionFailure(error: ApiError, what: 'selfie' | 'ID card image'): string {
  switch (error.kind) {
    case 'validation':
      return `The ${what} could not be used. Take a new picture and try again.`;
    case 'conflict':
      return `The ${what} was not accepted because your verification changed. The latest status is shown below.`;
    case 'rateLimited':
      return `You have used every ${what} attempt for this exam. Contact support if you need help.`;
    case 'forbidden':
      return 'You must be registered for this exam before you can verify your identity.';
    case 'unauthorized':
      return 'Your session has ended. Sign in again to continue.';
    case 'notFound':
      return 'This exam does not exist or is not available to you.';
    case 'network':
    case 'timeout':
      return `The ${what} was not sent. Check your connection and try again.`;
    default:
      return error.status === 503
        ? `The ${what} could not be saved right now. Try again in a moment.`
        : `The ${what} was not sent. Please try again.`;
  }
}
