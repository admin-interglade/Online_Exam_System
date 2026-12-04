import { z } from 'zod';

import { pageMetaSchema, paginationQuerySchema } from '../../common/http/pagination.js';
import { reportingPeriodSchema } from '../admin-dashboard/index.js';

import {
  EXPORT_FORMATS,
  EXPORT_STATUSES,
  EXPORT_TYPES,
  MAX_COMPARE,
  METRICS,
  MIN_COMPARE,
  SHARE_DELIVERY_STATUSES,
} from './school-performance.rules.js';

/**
 * School Performance Comparison DTOs (ADR 0019). Rates are percentages with one decimal, scores
 * percentages with two; both are `null` when there is nothing to compute them from — never 0.
 * Query and body schemas are strict: a parameter the endpoint does not take (an organization id,
 * an exam cycle) is a 400. Ids are checked against the caller's organization.
 */

const uuid = z.uuid();
const day = z.iso.date();
const count = z.number().int().min(0);
const nullableNumber = z.number().nullable();

/** `schoolIds=a,b,c` (comma-separated) or repeated; unique, trimmed. */
const schoolIdList = (min: number, max: number) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((value) =>
      (Array.isArray(value) ? value : value.split(','))
        .map((item) => item.trim())
        .filter((item) => item !== ''),
    )
    .pipe(
      z
        .array(uuid)
        .min(min, `Choose at least ${String(min)} schools.`)
        .max(max, `Choose at most ${String(max)} schools.`)
        .refine((ids) => new Set(ids).size === ids.length, 'A school is listed twice.'),
    );

export const filterFields = {
  from: day.optional(),
  to: day.optional(),
  categoryId: uuid.optional(),
  examLevelId: uuid.optional(),
  examId: uuid.optional(),
};

const filtersObject = z.strictObject(filterFields);
export type PerformanceFilters = z.infer<typeof filtersObject>;

export const noQuerySchema = z.strictObject({});

export const rankingsQuerySchema = paginationQuerySchema
  .extend({
    ...filterFields,
    metric: z.enum(METRICS).default('AVERAGE_SCORE'),
    /** Show only this school's line (its rank is still among all schools). */
    schoolId: uuid.optional(),
  })
  .strict();
export type RankingsQuery = z.infer<typeof rankingsQuerySchema>;

export const comparisonQuerySchema = z.strictObject({
  ...filterFields,
  schoolIds: schoolIdList(MIN_COMPARE, MAX_COMPARE),
});
export type ComparisonQuery = z.infer<typeof comparisonQuerySchema>;

export const sectionPerformanceQuerySchema = z.strictObject({
  /** Required: sections are only comparable within one exam. */
  examId: uuid,
  categoryId: uuid.optional(),
  schoolIds: schoolIdList(1, 100).optional(),
});
export type SectionPerformanceQuery = z.infer<typeof sectionPerformanceQuerySchema>;

export const schoolParamsSchema = z.strictObject({ schoolId: uuid });
export const schoolDetailQuerySchema = filtersObject;
export type SchoolDetailQuery = z.infer<typeof schoolDetailQuerySchema>;

// --- shared pieces ---------------------------------------------------------------------------

const schoolRefSchema = z.object({
  id: uuid,
  code: z.string().nullable(),
  name: z.string(),
  isActive: z.boolean(),
});

const levelRefSchema = z.object({ id: uuid, name: z.string(), sequence: z.number().int() });

const rankStatusSchema = z.enum(['RANKED', 'INSUFFICIENT_DATA', 'NO_DATA', 'NOT_RANKED']);

const rankSchema = z.object({
  rank: z.number().int().nullable(),
  status: rankStatusSchema,
  value: nullableNumber,
  sampleSize: count,
  minimumSample: count,
  rankedSchools: count,
});

export const figuresSchema = z.object({
  registered: count,
  appeared: count,
  absent: count,
  participationRate: nullableNumber,
  results: count,
  passed: count,
  failed: count,
  passRate: nullableNumber,
  averageScore: nullableNumber,
  qualifiers: count,
});

const levelQualifiersSchema = z.object({
  level: levelRefSchema,
  nextLevel: levelRefSchema.nullable(),
  studentsWithResults: count,
  qualifiers: count,
  qualificationRate: nullableNumber,
});

const appliedFiltersSchema = z.object({
  period: reportingPeriodSchema,
  categoryId: uuid.nullable(),
  examLevelId: uuid.nullable(),
  examId: uuid.nullable(),
});

const metricInfoSchema = z.object({
  metric: z.enum(METRICS),
  label: z.string(),
  definition: z.string(),
});

// --- options ---------------------------------------------------------------------------------

export const optionsSchema = z
  .object({
    timeZone: z.string(),
    today: day,
    defaultPeriod: reportingPeriodSchema,
    maxRangeDays: count,
    metrics: z.array(metricInfoSchema.extend({ minimumSample: count })),
    schools: z.array(schoolRefSchema),
    categories: z.array(z.object({ id: uuid, name: z.string(), isActive: z.boolean() })),
    examLevels: z.array(levelRefSchema.extend({ isActive: z.boolean() })),
    exams: z.array(
      z.object({
        id: uuid,
        code: z.string(),
        title: z.string(),
        examLevelId: uuid,
        categoryId: uuid,
        startsAt: z.string().nullable(),
      }),
    ),
    compare: z.object({ min: count, max: count }),
    /** No exam cycles exist (exams are not grouped into cycles); never faked. */
    filters: z.object({
      examCycle: z.object({ available: z.literal(false), reason: z.literal('NOT_IMPLEMENTED') }),
    }),
  })
  .meta({ id: 'SchoolPerformanceOptions' });
export type OptionsDto = z.infer<typeof optionsSchema>;

// --- rankings --------------------------------------------------------------------------------

export const rankingItemSchema = z.object({
  rank: z.number().int().nullable(),
  status: rankStatusSchema,
  school: schoolRefSchema,
  value: nullableNumber,
  sampleSize: count,
  minimumSample: count,
  figures: figuresSchema,
});

export const rankingsSchema = z
  .object({
    generatedAt: z.string(),
    metric: metricInfoSchema,
    filters: appliedFiltersSchema,
    rankedSchools: count,
    participatingSchools: count,
    items: z.array(rankingItemSchema),
    page: pageMetaSchema,
  })
  .meta({ id: 'SchoolPerformanceRankings' });
export type RankingsDto = z.infer<typeof rankingsSchema>;

// --- section performance ---------------------------------------------------------------------

const cellSchema = z.object({
  section: z.string(),
  /** Average section percentage; `null` = no results (not the same as 0). */
  average: nullableNumber,
  students: count,
});

const wholeSchema = z.object({ average: nullableNumber, students: count });

export const sectionPerformanceSchema = z
  .object({
    generatedAt: z.string(),
    exam: z.object({
      id: uuid,
      code: z.string(),
      title: z.string(),
      startsAt: z.string().nullable(),
      level: z.object({ id: uuid, name: z.string() }),
      category: z.object({ id: uuid, name: z.string() }),
    }),
    sections: z.array(z.string()),
    scale: z.object({ min: z.literal(0), max: z.literal(100), unit: z.literal('PERCENT') }),
    organization: z.object({ whole: wholeSchema, cells: z.array(cellSchema) }),
    schools: z.array(
      z.object({ school: schoolRefSchema, whole: wholeSchema, cells: z.array(cellSchema) }),
    ),
  })
  .meta({ id: 'SchoolSectionPerformance' });
export type SectionPerformanceDto = z.infer<typeof sectionPerformanceSchema>;

// --- comparison and detail -------------------------------------------------------------------

const ranksSchema = z.object({
  AVERAGE_SCORE: rankSchema,
  PASS_RATE: rankSchema,
  QUALIFIERS: rankSchema,
  PARTICIPATION: rankSchema,
});

const sectionLineSchema = z.object({ whole: wholeSchema, cells: z.array(cellSchema) });

export const comparisonSchema = z
  .object({
    generatedAt: z.string(),
    filters: appliedFiltersSchema,
    metrics: z.array(metricInfoSchema),
    /** Section names (only when one exam is selected). */
    sections: z.array(z.string()).nullable(),
    /** Why sections are missing: `SELECT_ONE_EXAM` (sections differ between exams). */
    sectionsUnavailableReason: z.enum(['SELECT_ONE_EXAM']).nullable(),
    schools: z.array(
      z.object({
        school: schoolRefSchema,
        figures: figuresSchema,
        ranks: ranksSchema,
        qualifiersByLevel: z.array(levelQualifiersSchema),
        sections: sectionLineSchema.nullable(),
      }),
    ),
  })
  .meta({ id: 'SchoolPerformanceComparison' });
export type ComparisonDto = z.infer<typeof comparisonSchema>;

export const schoolDetailSchema = z
  .object({
    generatedAt: z.string(),
    filters: appliedFiltersSchema,
    school: schoolRefSchema,
    figures: figuresSchema,
    ranks: ranksSchema,
    qualifiersByLevel: z.array(levelQualifiersSchema),
    /** Organization-wide figures over the active schools, for context. */
    organization: z.object({
      averageScore: nullableNumber,
      passRate: nullableNumber,
      participationRate: nullableNumber,
    }),
    exams: z.array(
      z.object({
        exam: z.object({ id: uuid, code: z.string(), title: z.string(), level: z.string() }),
        startsAt: z.string(),
        registered: count,
        appeared: count,
        participationRate: nullableNumber,
        results: count,
        passed: count,
        passRate: nullableNumber,
        averageScore: nullableNumber,
      }),
    ),
    sections: z
      .object({
        exam: z.object({ id: uuid, title: z.string() }),
        names: z.array(z.string()),
        school: sectionLineSchema,
        organization: sectionLineSchema,
      })
      .nullable(),
    sectionsUnavailableReason: z.enum(['SELECT_ONE_EXAM']).nullable(),
  })
  .meta({ id: 'SchoolPerformanceDetail' });
export type SchoolDetailDto = z.infer<typeof schoolDetailSchema>;

// --- exports ---------------------------------------------------------------------------------

export const createExportBodySchema = z
  .discriminatedUnion('reportType', [
    z.strictObject({
      reportType: z.literal('RANKING'),
      format: z.enum(EXPORT_FORMATS),
      filters: z.strictObject({
        ...filterFields,
        metric: z.enum(METRICS).default('AVERAGE_SCORE'),
      }),
    }),
    z.strictObject({
      reportType: z.literal('COMPARISON'),
      format: z.enum(EXPORT_FORMATS),
      filters: z.strictObject({
        ...filterFields,
        schoolIds: schoolIdList(MIN_COMPARE, MAX_COMPARE),
      }),
    }),
    z.strictObject({
      reportType: z.literal('HEATMAP'),
      format: z.enum(EXPORT_FORMATS),
      filters: z.strictObject({
        examId: uuid,
        categoryId: uuid.optional(),
        schoolIds: schoolIdList(1, 100).optional(),
      }),
    }),
  ])
  .meta({ id: 'CreateSchoolPerformanceExport' });
export type CreateExportBody = z.infer<typeof createExportBodySchema>;

export const exportParamsSchema = z.strictObject({ id: uuid });

export const exportSchema = z
  .object({
    id: uuid,
    reportType: z.enum(EXPORT_TYPES),
    format: z.enum(EXPORT_FORMATS),
    status: z.enum(EXPORT_STATUSES),
    filters: z.record(z.string(), z.unknown()),
    rowCount: z.number().int().nullable(),
    fileName: z.string().nullable(),
    sizeBytes: z.number().int().nullable(),
    requestedAt: z.string(),
    completedAt: z.string().nullable(),
    expiresAt: z.string().nullable(),
    error: z.object({ code: z.string(), message: z.string() }).nullable(),
    downloadAvailable: z.boolean(),
  })
  .meta({ id: 'SchoolPerformanceExport' });
export type ExportDto = z.infer<typeof exportSchema>;

// --- shares ----------------------------------------------------------------------------------

export const createShareBodySchema = z
  .strictObject({
    schoolId: uuid,
    /** Generated once per share dialog: a repeated submission returns the first share. */
    requestId: uuid,
    filters: filtersObject.default({}),
    message: z.string().trim().max(500).optional(),
  })
  .meta({ id: 'CreateSchoolPerformanceShare' });
export type CreateShareBody = z.infer<typeof createShareBodySchema>;

export const sharesQuerySchema = paginationQuerySchema
  .extend({ schoolId: uuid.optional() })
  .strict();
export type SharesQuery = z.infer<typeof sharesQuerySchema>;

export const shareParamsSchema = z.strictObject({ id: uuid });

const recipientSchema = z.object({
  id: uuid,
  name: z.string().nullable(),
  email: z.string(),
});

export const recipientsSchema = z
  .object({ school: schoolRefSchema, recipients: z.array(recipientSchema) })
  .meta({ id: 'SchoolPerformanceShareRecipients' });
export type RecipientsDto = z.infer<typeof recipientsSchema>;

export const shareSummarySchema = z.object({
  id: uuid,
  school: z.object({ id: uuid, name: z.string() }),
  sharedAt: z.string(),
  sharedBy: z.object({ id: uuid.nullable(), name: z.string().nullable() }),
  filters: z.record(z.string(), z.unknown()),
  message: z.string().nullable(),
  recipients: z.array(
    recipientSchema.extend({
      deliveryStatus: z.enum(SHARE_DELIVERY_STATUSES),
      deliveredAt: z.string().nullable(),
      viewedAt: z.string().nullable(),
    }),
  ),
});
export type ShareSummaryDto = z.infer<typeof shareSummarySchema>;

export const shareSchema = shareSummarySchema
  .extend({ report: schoolDetailSchema })
  .meta({ id: 'SchoolPerformanceShare' });
export type ShareDto = z.infer<typeof shareSchema>;

export const shareResultSchema = z.object({ share: shareSchema, replayed: z.boolean() });

export const sharePageSchema = z
  .object({ items: z.array(shareSummarySchema), page: pageMetaSchema })
  .meta({ id: 'SchoolPerformanceSharePage' });

// --- School Admin side -----------------------------------------------------------------------

export const sharedReportsQuerySchema = paginationQuerySchema.strict();
export type SharedReportsQuery = z.infer<typeof sharedReportsQuerySchema>;

export const sharedReportSummarySchema = z.object({
  id: uuid,
  sharedAt: z.string(),
  sharedBy: z.string().nullable(),
  filters: z.record(z.string(), z.unknown()),
  message: z.string().nullable(),
});

export const sharedReportPageSchema = z
  .object({ items: z.array(sharedReportSummarySchema), page: pageMetaSchema })
  .meta({ id: 'SharedPerformanceReportPage' });

export const sharedReportSchema = sharedReportSummarySchema
  .extend({ report: schoolDetailSchema })
  .meta({ id: 'SharedPerformanceReport' });
export type SharedReportDto = z.infer<typeof sharedReportSchema>;
