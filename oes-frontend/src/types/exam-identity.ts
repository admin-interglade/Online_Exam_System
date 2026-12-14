/**
 * Pre-exam identity verification, from oes-backend docs/exam-identity-verification-api.md.
 * Every value here is the server's decision: the browser never computes a score or an outcome.
 */

export const IDENTITY_STATUSES = [
  'PENDING',
  'IN_PROGRESS',
  'VERIFIED',
  'MISMATCH',
  'FAILED',
  'MANUAL_REVIEW',
] as const;
export type IdentityStatus = (typeof IDENTITY_STATUSES)[number];

export const IDENTITY_REASONS = [
  'BELOW_THRESHOLD',
  'NO_FACE_DETECTED',
  'NO_PROFILE_PHOTO',
  'SERVICE_UNAVAILABLE',
] as const;
export type IdentityReason = (typeof IDENTITY_REASONS)[number];

export const REVIEW_STATUSES = ['NOT_REQUIRED', 'PENDING', 'CLEARED', 'REJECTED'] as const;
export type IdentityReviewStatus = (typeof REVIEW_STATUSES)[number];

export const ID_CARD_REQUIREMENTS = ['NOT_REQUIRED', 'OPTIONAL', 'REQUIRED'] as const;
export type IdCardRequirement = (typeof ID_CARD_REQUIREMENTS)[number];

export const OUTCOME_POLICIES = ['ALLOW_WITH_REVIEW', 'BLOCK'] as const;
export type OutcomePolicy = (typeof OUTCOME_POLICIES)[number];

export const DOCUMENT_STATUSES = ['NOT_SUBMITTED', 'NOT_VERIFIED', 'VERIFIED', 'REJECTED'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export interface IdentityGateBlocker {
  /** e.g. IDENTITY_NOT_VERIFIED, IDENTITY_REVIEW_REQUIRED, ID_CARD_REQUIRED. */
  readonly code: string;
  readonly message: string;
}

export interface IdentityVerification {
  readonly examId: string;
  /** False: no selfie is asked for this exam. */
  readonly required: boolean;
  readonly policy: {
    readonly idCard: IdCardRequirement;
    readonly onMismatch: OutcomePolicy;
    readonly onMissingProfilePhoto: OutcomePolicy;
    readonly onServiceUnavailable: OutcomePolicy;
    readonly maxSubmissions: number;
  };
  readonly profilePhotoAvailable: boolean;
  readonly status: IdentityStatus;
  readonly reason: IdentityReason | null;
  /** The server's own sentence for the current state. */
  readonly message: string;
  /** The provider's similarity (0 to 1) when one was produced; shown as is, never computed. */
  readonly faceMatchScore: number | null;
  readonly reviewStatus: IdentityReviewStatus;
  readonly completedAt: string | null;
  readonly selfie: {
    readonly submissions: number;
    readonly maxSubmissions: number;
    readonly canSubmit: boolean;
    readonly lastSubmittedAt: string | null;
  };
  readonly idCard: {
    readonly requirement: IdCardRequirement;
    readonly submitted: boolean;
    readonly submittedAt: string | null;
    /** NOT_VERIFIED: stored as evidence; the document itself has not been authenticated. */
    readonly documentStatus: DocumentStatus;
    readonly canSubmit: boolean;
  };
  /** The same decision `POST /start` makes. */
  readonly gate: { readonly canStart: boolean; readonly blockers: readonly IdentityGateBlocker[] };
  readonly serverTime: string;
}

/** A captured image, ready to send: base64 without a `data:` prefix. */
export interface CapturedImage {
  readonly contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly data: string;
  /** An object URL of the same image for the review preview (revoke it when done). */
  readonly previewUrl: string;
  readonly sizeBytes: number;
}

export interface EvidenceSubmission {
  /** Chosen once per capture, so a repeated request is never stored or compared twice. */
  readonly submissionId: string;
  readonly image: CapturedImage;
}
