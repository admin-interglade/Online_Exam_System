import { http } from '@/services/api/api-client';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import { STUDENT_EXAM_START_ENDPOINTS } from '@/services/endpoints';
import {
  DOCUMENT_STATUSES,
  type EvidenceSubmission,
  ID_CARD_REQUIREMENTS,
  IDENTITY_REASONS,
  IDENTITY_STATUSES,
  type IdentityVerification,
  OUTCOME_POLICIES,
  REVIEW_STATUSES,
} from '@/types/exam-identity';

export const IDENTITY_VERIFICATION_QUERY_KEY = ['student', 'exam-identity'] as const;

export function identityVerificationQueryKey(examId: string) {
  return [...IDENTITY_VERIFICATION_QUERY_KEY, examId] as const;
}

/** A score from the server: a finite number from 0 to 1, or null. Anything else is broken. */
function score(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new ShapeError();
  }
  return value;
}

export function readIdentityVerification(data: unknown): IdentityVerification {
  const raw = record(data);
  const policy = record(raw.policy);
  const selfie = record(raw.selfie);
  const idCard = record(raw.idCard);
  const gate = record(raw.gate);
  const blockers = list(gate.blockers).map((item) => {
    const blocker = record(item);
    return { code: text(blocker.code), message: text(blocker.message) };
  });
  const reason = raw.reason === null || raw.reason === undefined ? null : raw.reason;
  return {
    examId: text(raw.examId),
    required: bool(raw.required),
    policy: {
      idCard: oneOf(policy.idCard, ID_CARD_REQUIREMENTS),
      onMismatch: oneOf(policy.onMismatch, OUTCOME_POLICIES),
      onMissingProfilePhoto: oneOf(policy.onMissingProfilePhoto, OUTCOME_POLICIES),
      onServiceUnavailable: oneOf(policy.onServiceUnavailable, OUTCOME_POLICIES),
      maxSubmissions: count(policy.maxSubmissions),
    },
    profilePhotoAvailable: bool(raw.profilePhotoAvailable),
    status: oneOf(raw.status, IDENTITY_STATUSES),
    reason: reason === null ? null : oneOf(reason, IDENTITY_REASONS),
    message: text(raw.message),
    faceMatchScore: score(raw.faceMatchScore),
    reviewStatus: oneOf(raw.reviewStatus, REVIEW_STATUSES),
    completedAt: nullableText(raw.completedAt),
    selfie: {
      submissions: count(selfie.submissions),
      maxSubmissions: count(selfie.maxSubmissions),
      canSubmit: bool(selfie.canSubmit),
      lastSubmittedAt: nullableText(selfie.lastSubmittedAt),
    },
    idCard: {
      requirement: oneOf(idCard.requirement, ID_CARD_REQUIREMENTS),
      submitted: bool(idCard.submitted),
      submittedAt: nullableText(idCard.submittedAt),
      documentStatus: oneOf(idCard.documentStatus, DOCUMENT_STATUSES),
      canSubmit: bool(idCard.canSubmit),
    },
    // Defensive: "can start" needs the server's flag AND no blocker in the same response.
    gate: { canStart: bool(gate.canStart) && blockers.length === 0, blockers },
    serverTime: text(raw.serverTime),
  };
}

export function parseIdentityVerification(payload: unknown): IdentityVerification {
  return parseEnvelope(payload, 'identity verification', readIdentityVerification);
}

const evidenceBody = ({ submissionId, image }: EvidenceSubmission) => ({
  submissionId,
  contentType: image.contentType,
  data: image.data,
});

/**
 * Pre-exam identity verification (student). Every call throws ApiError. Submissions are writes:
 * never retried by the client (the submission id makes a deliberate repeat harmless).
 */
export const examIdentityService = {
  async fetchIdentityVerification(
    examId: string,
    signal?: AbortSignal,
  ): Promise<IdentityVerification> {
    return parseIdentityVerification(
      await http.get<unknown>(STUDENT_EXAM_START_ENDPOINTS.identityVerification(examId), {
        signal,
      }),
    );
  },

  async submitSelfie(
    examId: string,
    submission: EvidenceSubmission,
  ): Promise<IdentityVerification> {
    return parseIdentityVerification(
      await http.post<unknown>(
        STUDENT_EXAM_START_ENDPOINTS.identitySelfie(examId),
        evidenceBody(submission),
      ),
    );
  },

  async submitIdCard(
    examId: string,
    submission: EvidenceSubmission,
  ): Promise<IdentityVerification> {
    return parseIdentityVerification(
      await http.post<unknown>(
        STUDENT_EXAM_START_ENDPOINTS.identityIdCard(examId),
        evidenceBody(submission),
      ),
    );
  },
};
