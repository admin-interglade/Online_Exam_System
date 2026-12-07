import { z } from 'zod';

import { idParamsSchema } from '../../common/validation/schemas.js';

export const templateQuerySchema = z.object({ format: z.enum(['xlsx', 'csv']).default('xlsx') });
export const reportQuerySchema = z.object({ format: z.enum(['csv', 'xlsx']).default('csv') });
export const importParamsSchema = idParamsSchema;

export const importRowSchema = z
  .object({
    rowNumber: z.number().int(),
    questionText: z.string().nullable(),
    category: z.string().nullable(),
    complexity: z.string().nullable(),
    answerType: z.string().nullable(),
    validation: z.enum(['VALID', 'INVALID']),
    duplicate: z.enum(['NONE', 'EXACT', 'SIMILAR']),
    duplicateReason: z.string().nullable(),
    /** What the backend did with the row; null in a preview. */
    action: z.enum(['IMPORTED', 'SKIPPED', 'REJECTED']).nullable(),
    reviewStatus: z.string().nullable(),
    issues: z.array(z.object({ field: z.string().nullable(), message: z.string() })),
  })
  .meta({ id: 'QuestionImportRow' });
export type ImportRowDto = z.infer<typeof importRowSchema>;

export const importResultSchema = z
  .object({
    /** Null for a preview (nothing is saved). */
    importId: z.uuid().nullable(),
    outcome: z.enum(['SUCCESS', 'PARTIAL', 'FAILED']),
    summary: z.object({
      totalRows: z.number().int(),
      importedCount: z.number().int().nullable(),
      failedCount: z.number().int(),
      exactDuplicateCount: z.number().int(),
      similarDuplicateCount: z.number().int().nullable(),
      pendingReviewCount: z.number().int().nullable(),
    }),
    errorReportAvailable: z.boolean(),
    /** True when an identical earlier import was returned instead of importing again. */
    replayed: z.boolean(),
    rows: z.array(importRowSchema),
  })
  .meta({ id: 'QuestionImportResult' });
export type ImportResultDto = z.infer<typeof importResultSchema>;
