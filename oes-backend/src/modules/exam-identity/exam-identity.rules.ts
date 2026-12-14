import type { FaceMatchResult } from '../../integrations/face-match/face-match-provider.js';
import type { IdentityVerificationOverride } from '../system-settings/index.js';

/**
 * Rules of pre-exam identity verification (docs/exam-identity-verification-api.md). Pure
 * functions, unit-tested without a database. The server is the only authority: the browser
 * shows what these functions decide and never computes a score or an outcome itself.
 */

export const VERIFICATION_STATUSES = [
  'PENDING',
  'IN_PROGRESS',
  'VERIFIED',
  'MISMATCH',
  'FAILED',
  'MANUAL_REVIEW',
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const VERIFICATION_REASONS = [
  'BELOW_THRESHOLD',
  'NO_FACE_DETECTED',
  'NO_PROFILE_PHOTO',
  'SERVICE_UNAVAILABLE',
] as const;
export type VerificationReason = (typeof VERIFICATION_REASONS)[number];

export const REVIEW_STATUSES = ['NOT_REQUIRED', 'PENDING', 'CLEARED', 'REJECTED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export type EvidenceType = 'SELFIE' | 'ID_CARD';
export type OutcomePolicy = 'ALLOW_WITH_REVIEW' | 'BLOCK';
export type IdCardRequirement = 'NOT_REQUIRED' | 'OPTIONAL' | 'REQUIRED';

/** Evidence and verification rows are kept as long as other proctoring data (exam-runner). */
export const IDENTITY_RETENTION_DAYS = 90;

/** A comparison that has not finished after this long is treated as abandoned. */
export const IN_PROGRESS_TIMEOUT_MS = 2 * 60_000;

export interface IdentityConfig {
  readonly required: boolean;
  readonly idCard: IdCardRequirement;
  readonly faceMatchThreshold: number;
  readonly onMismatch: OutcomePolicy;
  readonly onMissingProfilePhoto: OutcomePolicy;
  readonly onServiceUnavailable: OutcomePolicy;
  readonly maxSubmissions: number;
}

/**
 * Built-in defaults: verification is required exactly when the exam is proctored, a reviewable
 * outcome never blocks on its own (it is flagged for a reviewer), and no ID card is asked for.
 */
export function defaultIdentityConfig(proctoringEnabled: boolean): IdentityConfig {
  return {
    required: proctoringEnabled,
    idCard: 'NOT_REQUIRED',
    faceMatchThreshold: 0.8,
    onMismatch: 'ALLOW_WITH_REVIEW',
    onMissingProfilePhoto: 'ALLOW_WITH_REVIEW',
    onServiceUnavailable: 'ALLOW_WITH_REVIEW',
    maxSubmissions: 5,
  };
}

/** The defaults with the organization's `exams.identity-verification` override applied. */
export function resolveIdentityConfig(
  proctoringEnabled: boolean,
  override: IdentityVerificationOverride | undefined,
): IdentityConfig {
  const base = defaultIdentityConfig(proctoringEnabled);
  if (!override) return base;
  return {
    required: override.required ?? base.required,
    idCard: override.idCard ?? base.idCard,
    faceMatchThreshold: override.faceMatchThreshold ?? base.faceMatchThreshold,
    onMismatch: override.onMismatch ?? base.onMismatch,
    onMissingProfilePhoto: override.onMissingProfilePhoto ?? base.onMissingProfilePhoto,
    onServiceUnavailable: override.onServiceUnavailable ?? base.onServiceUnavailable,
    maxSubmissions: override.maxSubmissions ?? base.maxSubmissions,
  };
}

export interface Outcome {
  readonly status: 'VERIFIED' | 'MISMATCH' | 'FAILED' | 'MANUAL_REVIEW';
  readonly reason: VerificationReason | null;
  /** Rounded to 4 decimals; null when no comparison produced one. */
  readonly score: number | null;
}

/**
 * Turns what happened into the recorded outcome. `result` is null when the provider failed or
 * answered with something unusable; a score outside 0..1 is treated the same way, never trusted.
 */
export function classifyOutcome(input: {
  readonly hasProfilePhoto: boolean;
  readonly result: FaceMatchResult | null;
  readonly threshold: number;
}): Outcome {
  if (!input.hasProfilePhoto) {
    return { status: 'MANUAL_REVIEW', reason: 'NO_PROFILE_PHOTO', score: null };
  }
  const { result } = input;
  if (result === null) {
    return { status: 'MANUAL_REVIEW', reason: 'SERVICE_UNAVAILABLE', score: null };
  }
  if (result.outcome === 'NO_FACE_DETECTED') {
    return { status: 'FAILED', reason: 'NO_FACE_DETECTED', score: null };
  }
  if (!Number.isFinite(result.score) || result.score < 0 || result.score > 1) {
    return { status: 'MANUAL_REVIEW', reason: 'SERVICE_UNAVAILABLE', score: null };
  }
  const score = Math.round(result.score * 10_000) / 10_000;
  return score >= input.threshold
    ? { status: 'VERIFIED', reason: null, score }
    : { status: 'MISMATCH', reason: 'BELOW_THRESHOLD', score };
}

/** A mismatch or a manual-review outcome waits for a reviewer; anything else does not. */
export function reviewStatusFor(status: Outcome['status']): ReviewStatus {
  return status === 'MISMATCH' || status === 'MANUAL_REVIEW' ? 'PENDING' : 'NOT_REQUIRED';
}

/** The configured policy for a reviewable outcome (null: the outcome is not reviewable). */
export function policyFor(
  config: IdentityConfig,
  status: VerificationStatus,
  reason: VerificationReason | null,
): OutcomePolicy | null {
  if (status === 'MISMATCH') return config.onMismatch;
  if (status === 'MANUAL_REVIEW') {
    return reason === 'NO_PROFILE_PHOTO'
      ? config.onMissingProfilePhoto
      : config.onServiceUnavailable;
  }
  return null;
}

/** The stored state the gate and the response are computed from (null: nothing submitted). */
export interface VerificationState {
  readonly status: VerificationStatus;
  readonly reason: VerificationReason | null;
  readonly reviewStatus: ReviewStatus;
  readonly inProgressSince: Date | null;
  readonly selfieSubmissions: number;
  readonly idCardSubmitted: boolean;
}

/** IN_PROGRESS while a comparison runs (and has not been abandoned), else the stored status. */
export function displayStatus(state: VerificationState | null, now: Date): VerificationStatus {
  if (!state) return 'PENDING';
  if (isComparing(state, now)) return 'IN_PROGRESS';
  return state.status === 'IN_PROGRESS' ? 'PENDING' : state.status;
}

export function isComparing(state: VerificationState | null, now: Date): boolean {
  return (
    state?.inProgressSince != null &&
    now.getTime() - state.inProgressSince.getTime() < IN_PROGRESS_TIMEOUT_MS
  );
}

export const GATE_CODES = [
  'IDENTITY_NOT_VERIFIED',
  'IDENTITY_IN_PROGRESS',
  'IDENTITY_RETAKE_REQUIRED',
  'IDENTITY_REVIEW_REQUIRED',
  'IDENTITY_REJECTED',
  'ID_CARD_REQUIRED',
] as const;
export type GateCode = (typeof GATE_CODES)[number];

export interface GateBlocker {
  readonly code: GateCode;
  readonly message: string;
}

export interface GateResult {
  readonly canStart: boolean;
  readonly blockers: readonly GateBlocker[];
}

/**
 * Whether the identity checks allow the exam to start. A reviewer's decision wins over the
 * automatic outcome; a reviewable outcome follows the configured policy.
 */
export function evaluateGate(
  config: IdentityConfig,
  state: VerificationState | null,
  now: Date,
): GateResult {
  const blockers: GateBlocker[] = [];
  if (config.required) {
    const blocker = identityBlocker(config, state, now);
    if (blocker) blockers.push(blocker);
  }
  if (config.idCard === 'REQUIRED' && !state?.idCardSubmitted) {
    blockers.push({
      code: 'ID_CARD_REQUIRED',
      message: 'Capture a photo of your ID card before you start.',
    });
  }
  return { canStart: blockers.length === 0, blockers };
}

function identityBlocker(
  config: IdentityConfig,
  state: VerificationState | null,
  now: Date,
): GateBlocker | null {
  if (state?.reviewStatus === 'REJECTED') {
    return {
      code: 'IDENTITY_REJECTED',
      message: 'A reviewer could not confirm your identity. Contact support.',
    };
  }
  if (state?.reviewStatus === 'CLEARED') return null;
  const status = displayStatus(state, now);
  switch (status) {
    case 'VERIFIED':
      return null;
    case 'IN_PROGRESS':
      return { code: 'IDENTITY_IN_PROGRESS', message: 'Your selfie is still being checked.' };
    case 'FAILED':
      return {
        code: 'IDENTITY_RETAKE_REQUIRED',
        message: 'Your selfie could not be used. Take it again.',
      };
    case 'MISMATCH':
    case 'MANUAL_REVIEW': {
      const policy = policyFor(config, status, state?.reason ?? null);
      return policy === 'BLOCK'
        ? {
            code: 'IDENTITY_REVIEW_REQUIRED',
            message: 'A reviewer must confirm your identity before you can start.',
          }
        : null;
    }
    default:
      return {
        code: 'IDENTITY_NOT_VERIFIED',
        message: 'Take a selfie to verify your identity before you start.',
      };
  }
}

/** Whether the student may submit another selfie now. */
export function canRetake(
  config: IdentityConfig,
  state: VerificationState | null,
  now: Date,
): boolean {
  if (!state) return true;
  if (isComparing(state, now)) return false;
  if (state.reviewStatus === 'CLEARED' || state.reviewStatus === 'REJECTED') return false;
  if (state.status === 'VERIFIED') return false;
  return state.selfieSubmissions < config.maxSubmissions;
}

/** What the student reads about the current state. Never claims success that was not recorded. */
export function statusMessage(
  config: IdentityConfig,
  state: VerificationState | null,
  now: Date,
): string {
  if (!config.required) return 'Identity verification is not required for this exam.';
  if (state?.reviewStatus === 'CLEARED') return 'A reviewer confirmed your identity.';
  if (state?.reviewStatus === 'REJECTED') {
    return 'A reviewer could not confirm your identity. Contact support.';
  }
  const status = displayStatus(state, now);
  const policy = policyFor(config, status, state?.reason ?? null);
  const next =
    policy === 'BLOCK'
      ? ' You can start the exam once a reviewer confirms your identity.'
      : ' You can still start the exam.';
  switch (status) {
    case 'PENDING':
      return 'Take a selfie so we can confirm you are the registered student.';
    case 'IN_PROGRESS':
      return 'We are checking your selfie. This takes a few seconds.';
    case 'VERIFIED':
      return 'Your identity is verified.';
    case 'FAILED':
      return 'We could not find a single clear face in your selfie. Face the camera in good light and take it again.';
    case 'MISMATCH':
      return `Your selfie did not clearly match your registered photo and has been sent for review.${next}`;
    case 'MANUAL_REVIEW':
      return state?.reason === 'NO_PROFILE_PHOTO'
        ? `You have no registered profile photo to compare with, so your selfie has been sent for manual review.${next}`
        : `The verification service is unavailable, so your selfie has been sent for manual review.${next}`;
  }
}
