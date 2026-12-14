import { z } from 'zod';

import { ID_CARD_REQUIREMENTS, IDENTITY_OUTCOME_POLICIES } from '../system-settings/index.js';

import {
  GATE_CODES,
  REVIEW_STATUSES,
  VERIFICATION_REASONS,
  VERIFICATION_STATUSES,
} from './exam-identity.rules.js';

/**
 * Selfie and ID card images: the same limits as the profile photo, so a base64 JSON body stays
 * inside the default 1 MiB body limit (512,000 bytes of image are about 683 KB encoded).
 */
export const EVIDENCE_LIMITS = { maxBytes: 512_000, minBytes: 128 } as const;
export const EVIDENCE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export const examParamsSchema = z.object({ examId: z.uuid() });

/** `POST /selfie` and `POST /id-card`. */
export const evidenceBodySchema = z
  .strictObject({
    /** Chosen by the browser once per capture: repeating it never stores or compares twice. */
    submissionId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, {
      error: 'submissionId must be 8 to 64 letters, digits, - or _',
    }),
    contentType: z.enum(EVIDENCE_CONTENT_TYPES),
    /** Standard base64 of the image bytes, without a `data:` prefix. */
    data: z
      .string()
      .min(1)
      .max(Math.ceil((EVIDENCE_LIMITS.maxBytes * 4) / 3) + 8),
  })
  .meta({ id: 'IdentityEvidenceRequest' });
export type EvidenceBody = z.infer<typeof evidenceBodySchema>;

export const identityVerificationSchema = z
  .object({
    examId: z.uuid(),
    /** False: nothing is asked; `gate.canStart` is true unless an ID card is required. */
    required: z.boolean(),
    policy: z.object({
      idCard: z.enum(ID_CARD_REQUIREMENTS),
      onMismatch: z.enum(IDENTITY_OUTCOME_POLICIES),
      onMissingProfilePhoto: z.enum(IDENTITY_OUTCOME_POLICIES),
      onServiceUnavailable: z.enum(IDENTITY_OUTCOME_POLICIES),
      maxSubmissions: z.int(),
    }),
    /** Whether the student has a registered profile photo to compare with (never the photo). */
    profilePhotoAvailable: z.boolean(),
    status: z.enum(VERIFICATION_STATUSES),
    reason: z.enum(VERIFICATION_REASONS).nullable(),
    message: z.string(),
    /** The provider's similarity (0 to 1) when a comparison produced one; never computed here. */
    faceMatchScore: z.number().nullable(),
    reviewStatus: z.enum(REVIEW_STATUSES),
    /** When the current outcome was recorded (server time). */
    completedAt: z.iso.datetime().nullable(),
    selfie: z.object({
      submissions: z.int(),
      maxSubmissions: z.int(),
      canSubmit: z.boolean(),
      lastSubmittedAt: z.iso.datetime().nullable(),
    }),
    idCard: z.object({
      requirement: z.enum(ID_CARD_REQUIREMENTS),
      /** Capture is stored evidence only; it is not an authentication of the document. */
      submitted: z.boolean(),
      submittedAt: z.iso.datetime().nullable(),
      documentStatus: z.enum(['NOT_SUBMITTED', 'NOT_VERIFIED', 'VERIFIED', 'REJECTED']),
      canSubmit: z.boolean(),
    }),
    gate: z.object({
      canStart: z.boolean(),
      blockers: z.array(z.object({ code: z.enum(GATE_CODES), message: z.string() })),
    }),
    serverTime: z.iso.datetime(),
  })
  .meta({ id: 'ExamIdentityVerification' });
export type IdentityVerificationDto = z.infer<typeof identityVerificationSchema>;
