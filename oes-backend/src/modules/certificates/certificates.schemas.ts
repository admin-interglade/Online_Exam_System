import { z } from 'zod';

import { paginationQuerySchema } from '../../common/http/pagination.js';

import { templateConfigurationSchema } from './certificates.rules.js';
import {
  CERTIFICATE_STATUSES,
  CERTIFICATE_TYPES,
  JOB_STATUSES,
  TEMPLATE_STATUSES,
} from './certificates.tables.js';

/** Request and response DTOs of docs/certificates-api.md. */

const level = z.string().regex(/^[A-Z0-9_]{1,40}$/, 'Use a level code such as LEVEL_1.');
const reason = z.string().trim().min(3).max(500);

// --- params ------------------------------------------------------------------------------------

export const attemptParamsSchema = z.object({ attemptId: z.uuid() });
/** The certificate number (`CERT-2026-…`), case-insensitive. */
export const certificateParamsSchema = z.object({
  certificateId: z.string().trim().min(1).max(40),
});
export const verifyParamsSchema = z.object({
  certificateNumber: z.string().trim().min(1).max(40),
});
export const templateParamsSchema = z.object({ templateId: z.uuid() });
export const fileParamsSchema = z.object({ token: z.string().min(10).max(600) });

// --- student -----------------------------------------------------------------------------------

export const scorecardSchema = z
  .object({
    attemptId: z.uuid(),
    scorecardId: z.string(),
    level: z.string(),
    status: z.literal('AVAILABLE'),
    downloadUrl: z.string(),
    expiresIn: z.number().int(),
  })
  .meta({ id: 'ScorecardDownload' });

export const studentCertificateSchema = z
  .object({
    certificateId: z.string(),
    certificateType: z.enum(CERTIFICATE_TYPES),
    level: z.string(),
    levelName: z.string(),
    examName: z.string(),
    examCycle: z.string().nullable(),
    /** GENERATING (being prepared), ISSUED or REVOKED; superseded copies are not listed. */
    status: z.enum(CERTIFICATE_STATUSES),
    issuedAt: z.string().nullable(),
    /** The public verification page, relative to the web app: `/verify/<number>`. */
    verificationUrl: z.string(),
  })
  .meta({ id: 'StudentCertificate' });

export const downloadLinkSchema = z
  .object({
    certificateId: z.string(),
    downloadUrl: z.string(),
    /** Seconds until the link stops working; ask again afterwards. */
    expiresIn: z.number().int(),
  })
  .meta({ id: 'CertificateDownload' });

// --- public ------------------------------------------------------------------------------------

export const verificationSchema = z
  .object({
    valid: z.boolean(),
    certificateId: z.string(),
    certificateType: z.enum(CERTIFICATE_TYPES),
    studentName: z.string(),
    examName: z.string(),
    examLevel: z.string(),
    examCycle: z.string().nullable(),
    /** `YYYY-MM-DD`. */
    issuedAt: z.string().nullable(),
    status: z.enum(['VALID', 'REVOKED', 'SUPERSEDED']),
    revokedAt: z.string().nullable(),
    /** The certificate that replaced this one (SUPERSEDED only). */
    supersededBy: z.string().nullable(),
  })
  .meta({ id: 'CertificateVerification' });

// --- admin: templates --------------------------------------------------------------------------

export const templateSchema = z
  .object({
    templateId: z.uuid(),
    familyId: z.uuid(),
    name: z.string(),
    certificateType: z.enum(CERTIFICATE_TYPES),
    level: z.string(),
    templateVersion: z.number().int(),
    isLatest: z.boolean(),
    status: z.enum(TEMPLATE_STATUSES),
    configuration: templateConfigurationSchema,
    /** Certificates issued with this exact version (a used version is never changed again). */
    issuedCount: z.number().int(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'CertificateTemplate' });

export const templateListQuerySchema = z.object({
  certificateType: z.enum(CERTIFICATE_TYPES).optional(),
  level: level.optional(),
  status: z.enum(TEMPLATE_STATUSES).optional(),
  /** true: every version; default: the latest version of each template. */
  includeHistory: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

export const createTemplateBodySchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    certificateType: z.enum(CERTIFICATE_TYPES),
    level,
    /** A new template always starts at version 1. */
    templateVersion: z.literal(1).optional(),
    status: z.enum(TEMPLATE_STATUSES).default('ACTIVE'),
    configuration: templateConfigurationSchema,
  })
  .meta({ id: 'CreateCertificateTemplateRequest' });

export const updateTemplateBodySchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    certificateType: z.enum(CERTIFICATE_TYPES),
    level,
    /** The version being edited (optimistic lock): 409 when it is no longer the latest. */
    templateVersion: z.number().int().min(1),
    configuration: templateConfigurationSchema,
  })
  .meta({ id: 'UpdateCertificateTemplateRequest' });

export const templateSaveResultSchema = z
  .object({
    template: templateSchema,
    /** true: the edited version had issued certificates, so a new version was created. */
    versioned: z.boolean(),
    previousVersion: z.number().int().nullable(),
    /** Templates of the same type and level that were deactivated so this one is the active one. */
    deactivated: z.array(z.uuid()),
    message: z.string(),
  })
  .meta({ id: 'CertificateTemplateSaveResult' });

export const templateStatusBodySchema = z
  .strictObject({ status: z.enum(TEMPLATE_STATUSES) })
  .meta({ id: 'CertificateTemplateStatusRequest' });

// --- admin: certificates -----------------------------------------------------------------------

export const adminListQuerySchema = paginationQuerySchema.extend({
  /** Certificate number or student name. */
  q: z.string().trim().max(100).optional(),
  level: level.optional(),
  examCycle: z.string().trim().max(20).optional(),
  certificateType: z.enum(CERTIFICATE_TYPES).optional(),
  status: z.enum(CERTIFICATE_STATUSES).optional(),
  /** FAILED: only certificates whose generation failed (retrying or dead). */
  generation: z.enum(['FAILED']).optional(),
});

const generationSchema = z.object({
  status: z.enum(JOB_STATUSES),
  attempts: z.number().int(),
  maxAttempts: z.number().int(),
  lastError: z.string().nullable(),
  nextRunAt: z.string().nullable(),
});

export const adminCertificateSchema = z
  .object({
    certificateId: z.string(),
    certificateType: z.enum(CERTIFICATE_TYPES),
    level: z.string(),
    levelName: z.string(),
    examName: z.string(),
    examCycle: z.string().nullable(),
    status: z.enum(CERTIFICATE_STATUSES),
    revision: z.number().int(),
    issuedAt: z.string().nullable(),
    createdAt: z.string(),
    student: z.object({ name: z.string(), schoolName: z.string().nullable() }),
    generation: generationSchema.nullable(),
    /** The student's result was re-evaluated after this certificate was created. */
    outdatedResult: z.boolean(),
  })
  .meta({ id: 'AdminCertificate' });

export const adminCertificateDetailSchema = adminCertificateSchema
  .extend({
    resultVersion: z.number().int(),
    template: z
      .object({ templateId: z.uuid(), name: z.string(), templateVersion: z.number().int() })
      .nullable(),
    revokedAt: z.string().nullable(),
    revokedBy: z.string().nullable(),
    revocationReason: z.string().nullable(),
    supersedes: z.string().nullable(),
    supersededBy: z.string().nullable(),
    verificationUrl: z.string(),
    /** A short-lived link to the PDF (issued, revoked or superseded certificates). */
    downloadUrl: z.string().nullable(),
    expiresIn: z.number().int().nullable(),
    history: z.array(
      z.object({
        event: z.string(),
        at: z.string(),
        actor: z.string().nullable(),
        reason: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: 'AdminCertificateDetail' });

export const regenerateBodySchema = z
  .strictObject({ reason })
  .meta({ id: 'RegenerateCertificateRequest' });

export const regenerateResultSchema = z
  .object({
    /** NEW_REVISION: a new certificate replaces the issued one; RETRY: generation re-queued. */
    kind: z.enum(['NEW_REVISION', 'RETRY']),
    certificateId: z.string(),
    previousCertificateId: z.string().nullable(),
    status: z.enum(CERTIFICATE_STATUSES),
  })
  .meta({ id: 'RegenerateCertificateResult' });

export const certificateStatusBodySchema = z
  .strictObject({ status: z.literal('REVOKED'), reason })
  .meta({ id: 'CertificateStatusRequest' });

export type CreateTemplateBody = z.infer<typeof createTemplateBodySchema>;
export type UpdateTemplateBody = z.infer<typeof updateTemplateBodySchema>;
export type TemplateDto = z.infer<typeof templateSchema>;
export type TemplateSaveResultDto = z.infer<typeof templateSaveResultSchema>;
export type TemplateListQuery = z.infer<typeof templateListQuerySchema>;
export type AdminListQuery = z.infer<typeof adminListQuerySchema>;
export type AdminCertificateDto = z.infer<typeof adminCertificateSchema>;
export type AdminCertificateDetailDto = z.infer<typeof adminCertificateDetailSchema>;
export type StudentCertificateDto = z.infer<typeof studentCertificateSchema>;
export type VerificationDto = z.infer<typeof verificationSchema>;
export type ScorecardDto = z.infer<typeof scorecardSchema>;
export type DownloadLinkDto = z.infer<typeof downloadLinkSchema>;
export type RegenerateResultDto = z.infer<typeof regenerateResultSchema>;
