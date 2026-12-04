import { z } from 'zod';

import { pageMetaSchema, paginationQuerySchema } from '../../common/http/pagination.js';

import { PROCESSING_STATUSES, UPLOAD_STATUSES } from './bulk-uploads.tables.js';

/** API contract of bulk student registration (ADR 0013). */

export const uploadParamsSchema = z.strictObject({ id: z.uuid() });
export const noQuerySchema = z.strictObject({});

export const uploadQuerySchema = z.strictObject({
  /** The original file name (the body is the raw file). */
  fileName: z.string().trim().min(1).max(200),
  /** The upload whose failed rows this file corrects (a retry). */
  parentUploadId: z.uuid().optional(),
});

export const templateQuerySchema = z.strictObject({
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
});

export const REPORT_TYPES = ['validation-errors', 'results', 'failed-rows'] as const;

export const reportQuerySchema = z.strictObject({
  type: z.enum(REPORT_TYPES),
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
});

export const commitBodySchema = z.strictObject({
  /** Must be `true`: the School Admin has read the final summary. */
  confirmRegistration: z.literal(true, { error: 'Confirm the registration to continue.' }),
});

const issueSchema = z.object({
  field: z.string(),
  code: z.string(),
  message: z.string(),
  severity: z.enum(['ERROR', 'DUPLICATE', 'WARNING']),
});

const uploadRefSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  status: z.enum(UPLOAD_STATUSES),
  createdAt: z.string(),
});

export const uploadSummarySchema = z
  .object({
    id: z.uuid(),
    /** The job id shown to people, e.g. BULK-1001. */
    reference: z.string(),
    fileName: z.string(),
    fileFormat: z.enum(['XLSX', 'CSV']),
    fileSizeBytes: z.number().int(),
    status: z.enum(UPLOAD_STATUSES),
    uploadedBy: z.object({ id: z.uuid().nullable(), name: z.string().nullable() }),
    uploadedAt: z.string(),
    completedAt: z.string().nullable(),
    totalRows: z.number().int(),
    validRows: z.number().int(),
    invalidRows: z.number().int(),
    duplicateRows: z.number().int(),
    reviewRows: z.number().int(),
    createdCount: z.number().int(),
    failedCount: z.number().int(),
    skippedCount: z.number().int(),
    /** Rows confirmed for registration and not processed yet. */
    pendingCount: z.number().int(),
    parent: uploadRefSchema.nullable(),
    reports: z.array(z.enum(REPORT_TYPES)),
  })
  .meta({ id: 'BulkUploadSummary' });

export const uploadDetailSchema = uploadSummarySchema
  .extend({
    ignoredColumns: z.array(z.string()),
    validatedAt: z.string().nullable(),
    confirmedAt: z.string().nullable(),
    startedAt: z.string().nullable(),
    cancelledAt: z.string().nullable(),
    /** A READY upload must be confirmed before this, or it expires. */
    confirmBefore: z.string().nullable(),
    /** What confirming does with each kind of row (the duplicate policy is SKIP). */
    duplicatePolicy: z.literal('SKIP'),
    errorMessage: z.string().nullable(),
    notifications: z.object({
      sent: z.number().int(),
      failed: z.number().int(),
      pending: z.number().int(),
    }),
    retries: z.array(uploadRefSchema),
    /** An earlier upload of the very same file at this school, if any (a likely mistake). */
    sameFileAs: uploadRefSchema.nullable(),
    allowedActions: z.array(z.enum(['CONFIRM', 'CANCEL', 'RETRY_FAILED'])),
    /** The retried upload's failed rows, for the "N failed records will be retried" summary. */
    parentFailedRows: z.number().int().nullable(),
  })
  .meta({ id: 'BulkUploadDetail' });

export type UploadSummaryDto = z.infer<typeof uploadSummarySchema>;
export type UploadDetailDto = z.infer<typeof uploadDetailSchema>;

export const listUploadsQuerySchema = paginationQuerySchema
  .extend({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    status: z.enum(UPLOAD_STATUSES).optional(),
    /** File name or job id (part of). */
    q: z.string().trim().max(100).optional(),
  })
  .strict()
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    error: 'The start date must be on or before the end date.',
    path: ['to'],
  });

export type ListUploadsQuery = z.infer<typeof listUploadsQuerySchema>;

export const uploadPageSchema = z
  .object({ items: z.array(uploadSummarySchema), page: pageMetaSchema })
  .meta({ id: 'BulkUploadPage' });

export const ROW_FILTERS = [
  'VALID',
  'INVALID',
  'DUPLICATE',
  'REVIEW',
  ...PROCESSING_STATUSES,
] as const;

export const listRowsQuerySchema = paginationQuerySchema
  .extend({ status: z.enum(ROW_FILTERS).optional() })
  .strict();

export type ListRowsQuery = z.infer<typeof listRowsQuerySchema>;

export const uploadRowSchema = z.object({
  rowNumber: z.number().int(),
  /** The row of the earlier upload this corrected row came from (retry files). */
  originalRow: z.number().int().nullable(),
  studentName: z.string().nullable(),
  email: z.string().nullable(),
  mobile: z.string().nullable(),
  grade: z.string().nullable(),
  validationStatus: z.enum(['VALID', 'INVALID', 'DUPLICATE']),
  processingStatus: z.enum(PROCESSING_STATUSES).nullable(),
  categoryName: z.string().nullable(),
  studentId: z.uuid().nullable(),
  issues: z.array(issueSchema),
});

export const uploadRowPageSchema = z
  .object({ items: z.array(uploadRowSchema), page: pageMetaSchema })
  .meta({ id: 'BulkUploadRowPage' });

export const commitResultSchema = z.object({
  upload: uploadDetailSchema,
  /** True when this upload had already been confirmed (nothing was queued twice). */
  alreadyConfirmed: z.boolean(),
});

export const uploadOptionsSchema = z
  .object({
    maxRows: z.number().int(),
    maxFileBytes: z.number().int(),
    formats: z.array(z.enum(['XLSX', 'CSV'])),
    columns: z.array(
      z.object({
        field: z.string(),
        header: z.string(),
        required: z.boolean(),
        description: z.string(),
        example: z.string(),
      }),
    ),
    confirmWithinHours: z.number().int(),
    retentionDays: z.number().int(),
    duplicatePolicy: z.literal('SKIP'),
  })
  .meta({ id: 'BulkUploadOptions' });
