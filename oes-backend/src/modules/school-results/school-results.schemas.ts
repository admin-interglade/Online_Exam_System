import { z } from 'zod';

import { pageMetaSchema, paginationQuerySchema } from '../../common/http/pagination.js';

import {
  EXPORT_FORMATS,
  EXPORT_STATUSES,
  QUALIFICATION_STATUSES,
  REPORT_TYPES,
  RESULT_STATUSES,
} from './school-results.rules.js';

/**
 * School Results and Reports DTOs (ADR 0014). Everything is about the caller's school, taken
 * from the session: every query object is strict, so `schoolId` (or any unknown parameter) is a
 * 400. Scores are numbers; averages and differences have one decimal; `null` means "no data".
 */

const day = z.iso.date();
const grade = z.coerce.number().int().min(1).max(12);

/** Both dates or neither, and `to` not before `from`. */
function checkRange(
  value: { from?: string | undefined; to?: string | undefined },
  ctx: z.RefinementCtx,
) {
  if ((value.from === undefined) !== (value.to === undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: [value.from === undefined ? 'from' : 'to'],
      message: 'Send both from and to, or neither.',
    });
  } else if (value.from !== undefined && value.to !== undefined && value.to < value.from) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'to must not be before from.' });
  }
}

// --- filters ----------------------------------------------------------------------------------

const resultsFilterShape = {
  examId: z.uuid().optional(),
  examLevelId: z.uuid().optional(),
  grade: grade.optional(),
  /** Exam date range (the exam's start day in the organization's time zone), both included. */
  from: day.optional(),
  to: day.optional(),
  resultStatus: z.enum(RESULT_STATUSES).optional(),
  qualificationStatus: z.enum(QUALIFICATION_STATUSES).optional(),
};

const qualifiedFilterShape = {
  examId: z.uuid().optional(),
  /** The qualifying (completed) level. */
  examLevelId: z.uuid().optional(),
  grade: grade.optional(),
  from: day.optional(),
  to: day.optional(),
  qualificationStatus: z.enum(QUALIFICATION_STATUSES).default('QUALIFIED'),
};

const sectionFilterShape = {
  examId: z.uuid(),
  grade: grade.optional(),
};

export const RESULT_SORT_FIELDS = ['examDate', 'studentName', 'grade', 'score'] as const;
export type ResultSortField = (typeof RESULT_SORT_FIELDS)[number];

const SORT_PATTERN = new RegExp(`^-?(${RESULT_SORT_FIELDS.join('|')})$`);
/** `-examDate,studentName`: allowlisted fields only, `-` for descending. */
const sort = z
  .string()
  .max(100)
  .default('-examDate,studentName')
  .refine((value) => value.split(',').every((part) => SORT_PATTERN.test(part.trim())), {
    error: `Sort by ${RESULT_SORT_FIELDS.join(', ')} (prefix - for descending).`,
  })
  .transform((value) =>
    value.split(',').map((part) => {
      const text = part.trim();
      return {
        field: text.replace(/^-/, '') as ResultSortField,
        direction: text.startsWith('-') ? ('desc' as const) : ('asc' as const),
      };
    }),
  );

export const resultsFiltersSchema = z.strictObject(resultsFilterShape).superRefine(checkRange);
export type ResultsFilters = z.infer<typeof resultsFiltersSchema>;

export const resultsQuerySchema = z
  .strictObject({ ...resultsFilterShape, ...paginationQuerySchema.shape, sort })
  .superRefine(checkRange);
export type ResultsQuery = z.infer<typeof resultsQuerySchema>;

export const qualifiedFiltersSchema = z.strictObject(qualifiedFilterShape).superRefine(checkRange);
export type QualifiedFilters = z.infer<typeof qualifiedFiltersSchema>;

export const qualifiedQuerySchema = z
  .strictObject({ ...qualifiedFilterShape, ...paginationQuerySchema.shape })
  .superRefine(checkRange);
export type QualifiedQuery = z.infer<typeof qualifiedQuerySchema>;

export const sectionPerformanceQuerySchema = z.strictObject(sectionFilterShape);
export type SectionPerformanceQuery = z.infer<typeof sectionPerformanceQuerySchema>;

export const optionsQuerySchema = z.strictObject({});
export const exportsListQuerySchema = z.strictObject({});
export const exportParamsSchema = z.strictObject({ id: z.uuid() });

// --- shared DTO parts ---------------------------------------------------------------------------

const levelSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  sequence: z.number().int(),
});

const examRefSchema = z.object({ id: z.uuid(), code: z.string(), title: z.string() });

const scoreSchema = z.object({
  marksObtained: z.number(),
  totalMarks: z.number(),
  percentage: z.number().min(0).max(100),
});

// --- options ------------------------------------------------------------------------------------

export const optionsSchema = z
  .object({
    school: z.object({ id: z.uuid(), code: z.string().nullable(), name: z.string() }),
    timeZone: z.string(),
    today: day,
    grades: z.array(z.number().int()),
    examLevels: z.array(levelSchema),
    exams: z.array(examRefSchema.extend({ examLevelId: z.uuid(), examDate: day.nullable() })),
    resultStatuses: z.array(z.enum(RESULT_STATUSES)),
    qualificationStatuses: z.array(z.enum(QUALIFICATION_STATUSES)),
    reportTypes: z.array(z.enum(REPORT_TYPES)),
    exportFormats: z.array(z.enum(EXPORT_FORMATS)),
    exportLimits: z.object({
      maxRows: z.object({ XLSX: z.number().int(), PDF: z.number().int() }),
      retentionHours: z.number().int(),
    }),
    minimumComparisonResults: z.number().int(),
  })
  .meta({ id: 'SchoolResultsOptions' });
export type OptionsDto = z.infer<typeof optionsSchema>;

// --- results ------------------------------------------------------------------------------------

export const resultRowSchema = z
  .object({
    studentId: z.uuid(),
    studentName: z.string(),
    grade: z.number().int(),
    exam: examRefSchema,
    examLevel: levelSchema,
    examDate: day.nullable(),
    /** `null` while the result is not published. */
    score: scoreSchema.nullable(),
    resultStatus: z.enum(RESULT_STATUSES),
    qualificationStatus: z.enum(QUALIFICATION_STATUSES),
    nextEligibleLevel: levelSchema.nullable(),
    publishedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'SchoolResultRow' });
export type ResultRowDto = z.infer<typeof resultRowSchema>;

export const resultsPageSchema = z
  .object({ items: z.array(resultRowSchema), page: pageMetaSchema })
  .meta({ id: 'SchoolResultsPage' });

// --- section performance ------------------------------------------------------------------------

const comparisonShape = {
  schoolAverage: z.number().nullable(),
  overallAverage: z.number().nullable(),
  difference: z.number().nullable(),
  schoolStudents: z.number().int().min(0),
  overallStudents: z.number().int().min(0),
  comparison: z.enum(['AVAILABLE', 'TOO_FEW_RESULTS']),
};

export const sectionPerformanceSchema = z
  .object({
    exam: examRefSchema.extend({ examDate: day.nullable(), level: levelSchema }),
    grade: z.number().int().nullable(),
    unit: z.literal('PERCENTAGE'),
    totals: z.object(comparisonShape),
    sections: z.array(z.object({ sectionName: z.string(), ...comparisonShape })),
    minimumComparisonResults: z.number().int(),
  })
  .meta({ id: 'SchoolSectionPerformance' });
export type SectionPerformanceDto = z.infer<typeof sectionPerformanceSchema>;

// --- exports ------------------------------------------------------------------------------------

export const createExportBodySchema = z
  .discriminatedUnion('reportType', [
    z.strictObject({
      reportType: z.literal('RESULTS'),
      format: z.enum(EXPORT_FORMATS),
      filters: resultsFiltersSchema.default({}),
      sort: sort.optional(),
    }),
    z.strictObject({
      reportType: z.literal('QUALIFIED_STUDENTS'),
      format: z.enum(EXPORT_FORMATS),
      filters: qualifiedFiltersSchema.default({ qualificationStatus: 'QUALIFIED' }),
    }),
    z.strictObject({
      reportType: z.literal('SECTION_PERFORMANCE'),
      format: z.enum(EXPORT_FORMATS),
      filters: sectionPerformanceQuerySchema,
    }),
  ])
  .meta({ id: 'CreateSchoolReportExport' });
export type CreateExportBody = z.infer<typeof createExportBodySchema>;

export const exportSchema = z
  .object({
    id: z.uuid(),
    reportType: z.enum(REPORT_TYPES),
    format: z.enum(EXPORT_FORMATS),
    status: z.enum(EXPORT_STATUSES),
    filters: z.record(z.string(), z.unknown()),
    rowCount: z.number().int().nullable(),
    fileName: z.string().nullable(),
    sizeBytes: z.number().int().nullable(),
    requestedAt: z.iso.datetime(),
    completedAt: z.iso.datetime().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    error: z.object({ code: z.string(), message: z.string() }).nullable(),
    /** True while the file can be downloaded. */
    downloadAvailable: z.boolean(),
  })
  .meta({ id: 'SchoolReportExport' });
export type ExportDto = z.infer<typeof exportSchema>;
