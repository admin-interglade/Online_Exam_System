import { z } from 'zod';

import { paymentsSummarySchema, reportingPeriodSchema } from '../admin-dashboard/index.js';

import {
  FUNNEL_STAGES,
  PROCTORING_SEVERITIES,
  RANKING_METRICS,
  REVIEW_STATUSES,
} from './organization-dashboard.rules.js';

/**
 * Organization Admin dashboard DTOs (ADR 0015). One endpoint per widget so each widget loads,
 * fails and retries on its own. Counts are integers; rates are percentages with one decimal or
 * `null` when there is nothing to divide by; money is a decimal string per ISO-4217 currency.
 */

const count = z.number().int().min(0);
const day = z.iso.date();
const nullableRate = z.number().nullable();
const uuid = z.uuid();

// --- filters ----------------------------------------------------------------------------------

/**
 * Every widget's filters are a subset of these. Ids are checked against the caller's
 * organization (400 for an id the organization does not have). There is no exam-cycle filter:
 * the system has no exam cycles yet (`overview.filters.examCycle`).
 */
const filterFields = {
  from: day.optional(),
  to: day.optional(),
  schoolId: uuid.optional(),
  categoryId: uuid.optional(),
  examLevelId: uuid.optional(),
  examId: uuid.optional(),
};

export const DASHBOARD_FILTERS = [
  'period',
  'schoolId',
  'categoryId',
  'examLevelId',
  'examId',
] as const;
export type DashboardFilter = (typeof DASHBOARD_FILTERS)[number];

export const overviewQuerySchema = z.strictObject({});

export const summaryQuerySchema = z.strictObject({
  schoolId: filterFields.schoolId,
  categoryId: filterFields.categoryId,
});
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;

export const registrationsQuerySchema = z.strictObject(filterFields);
export type RegistrationsQuery = z.infer<typeof registrationsQuerySchema>;

export const examPerformanceQuerySchema = z.strictObject(filterFields);
export type ExamPerformanceQuery = z.infer<typeof examPerformanceQuerySchema>;

export const topSchoolsQuerySchema = z.strictObject({
  from: filterFields.from,
  to: filterFields.to,
  categoryId: filterFields.categoryId,
  examLevelId: filterFields.examLevelId,
  examId: filterFields.examId,
  metric: z.enum(RANKING_METRICS).default('performance'),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});
export type TopSchoolsQuery = z.infer<typeof topSchoolsQuerySchema>;

export const proctoringQuerySchema = z.strictObject(filterFields);
export type ProctoringQuery = z.infer<typeof proctoringQuerySchema>;

export const schoolParamsSchema = z.strictObject({ schoolId: uuid });

export const schoolDashboardQuerySchema = z.strictObject({
  from: filterFields.from,
  to: filterFields.to,
  categoryId: filterFields.categoryId,
  examLevelId: filterFields.examLevelId,
  examId: filterFields.examId,
});
export type SchoolDashboardQuery = z.infer<typeof schoolDashboardQuerySchema>;

// --- overview ---------------------------------------------------------------------------------

export const WIDGETS = [
  'summary',
  'registrations',
  'examPerformance',
  'topSchools',
  'proctoring',
] as const;
export type WidgetId = (typeof WIDGETS)[number];

const availabilitySchema = z.object({
  available: z.boolean(),
  /** Why something is unavailable; `null` when available. */
  reason: z.enum(['NOT_IMPLEMENTED']).nullable(),
});

export const overviewSchema = z
  .object({
    generatedAt: z.iso.datetime(),
    organization: z.object({ id: uuid, code: z.string(), name: z.string() }),
    timeZone: z.string(),
    today: day,
    defaultPeriod: reportingPeriodSchema,
    maxRangeDays: z.number().int(),
    widgets: z.record(
      z.enum(WIDGETS),
      availabilitySchema.extend({ filters: z.array(z.enum(DASHBOARD_FILTERS)) }),
    ),
    /** Filters the story asks for that the data cannot support yet. */
    filters: z.object({ examCycle: availabilitySchema }),
    filterOptions: z.object({
      schools: z.array(
        z.object({
          id: uuid,
          code: z.string().nullable(),
          name: z.string(),
          isActive: z.boolean(),
        }),
      ),
      categories: z.array(z.object({ id: uuid, name: z.string(), isActive: z.boolean() })),
      examLevels: z.array(
        z.object({ id: uuid, name: z.string(), sequence: z.number().int(), isActive: z.boolean() }),
      ),
      exams: z.array(
        z.object({
          id: uuid,
          code: z.string(),
          title: z.string(),
          examLevelId: uuid,
          categoryId: uuid,
          startsAt: z.iso.datetime().nullable(),
        }),
      ),
    }),
  })
  .meta({ id: 'OrganizationDashboardOverview' });
export type OverviewDto = z.infer<typeof overviewSchema>;

// --- summary ----------------------------------------------------------------------------------

const studentStatusCountsSchema = z.object({
  total: count,
  /** `users.status = ACTIVE`. */
  active: count,
  /** `PENDING_PAYMENT`: registered, registration fee not paid. */
  pendingPayment: count,
  /** `SUSPENDED` or `DISABLED`. */
  inactive: count,
});

export const summarySchema = z
  .object({
    generatedAt: z.iso.datetime(),
    schools: z.object({ total: count, active: count, inactive: count }),
    students: studentStatusCountsSchema.extend({
      byStatus: z.array(z.object({ status: z.string(), count })),
      /** Students who typed a school name not in the list (no school). */
      atUnlistedSchool: count,
    }),
    bySchool: z.array(
      studentStatusCountsSchema.extend({
        schoolId: uuid,
        code: z.string().nullable(),
        name: z.string(),
        isActive: z.boolean(),
      }),
    ),
  })
  .meta({ id: 'OrganizationDashboardSummary' });
export type SummaryDto = z.infer<typeof summarySchema>;

// --- registrations funnel ---------------------------------------------------------------------

const conversionSchema = z.object({
  denominatorStage: z.enum(FUNNEL_STAGES),
  denominator: count,
  rate: nullableRate,
});

export const funnelSchema = z.array(
  z.object({
    stage: z.enum(FUNNEL_STAGES),
    count,
    fromPrevious: conversionSchema.nullable(),
    fromRegistered: conversionSchema.nullable(),
  }),
);

export const registrationsSchema = z
  .object({
    generatedAt: z.iso.datetime(),
    timeZone: z.string(),
    range: reportingPeriodSchema,
    funnel: funnelSchema,
    trend: z.object({
      granularity: z.enum(['DAY', 'WEEK']),
      /** One point per day or ISO week of the range (week = its Monday), zeros included. */
      points: z.array(z.object({ periodStart: day, registered: count, paid: count })),
    }),
  })
  .meta({ id: 'OrganizationDashboardRegistrations' });
export type RegistrationsDto = z.infer<typeof registrationsSchema>;

// --- exam performance -------------------------------------------------------------------------

const participationSchema = z.object({
  registered: count,
  appeared: count,
  absent: count,
  resultsPublished: count,
  resultsPending: count,
  passed: count,
  failed: count,
  participationRate: nullableRate,
  passRate: nullableRate,
});

export const examPerformanceSchema = z
  .object({
    generatedAt: z.iso.datetime(),
    timeZone: z.string(),
    range: reportingPeriodSchema,
    totals: participationSchema.extend({ exams: count }),
    byLevel: z.array(
      participationSchema.extend({
        examLevelId: uuid,
        levelName: z.string(),
        sequence: z.number().int(),
        exams: count,
      }),
    ),
    byExam: z.array(
      participationSchema.extend({
        examId: uuid,
        code: z.string(),
        title: z.string(),
        startsAt: z.iso.datetime(),
        examLevelId: uuid,
        levelName: z.string(),
        categoryName: z.string(),
      }),
    ),
    bySchool: z.array(
      participationSchema.extend({
        schoolId: uuid,
        code: z.string().nullable(),
        name: z.string(),
      }),
    ),
  })
  .meta({ id: 'OrganizationDashboardExamPerformance' });
export type ExamPerformanceDto = z.infer<typeof examPerformanceSchema>;

// --- top schools ------------------------------------------------------------------------------

export const topSchoolsSchema = z
  .object({
    generatedAt: z.iso.datetime(),
    timeZone: z.string(),
    range: reportingPeriodSchema,
    criteria: z.object({
      metric: z.enum(RANKING_METRICS),
      description: z.string(),
      minimum: z.object({ field: z.enum(['results', 'registered']), value: z.number().int() }),
      tieRule: z.literal('SHARED_RANK'),
      displayOrder: z.string(),
    }),
    rankedSchools: count,
    participatingSchools: count,
    organizationAveragePercentage: z.number().nullable(),
    items: z.array(
      z.object({
        rank: z.number().int(),
        schoolId: uuid,
        code: z.string().nullable(),
        name: z.string(),
        totalStudents: count,
        registered: count,
        appeared: count,
        participationRate: nullableRate,
        results: count,
        averagePercentage: z.number().nullable(),
        passRate: nullableRate,
      }),
    ),
  })
  .meta({ id: 'OrganizationDashboardTopSchools' });
export type TopSchoolsDto = z.infer<typeof topSchoolsSchema>;

// --- proctoring -------------------------------------------------------------------------------

const proctoringCountsSchema = z.object({
  /** WARNING + CRITICAL events. */
  incidents: count,
  bySeverity: z.array(z.object({ severity: z.enum(PROCTORING_SEVERITIES), count })),
  /** Distinct attempts with at least one incident. */
  attemptsWithIncidents: count,
  /** Flagged snapshots (non-empty `flags`) by review status. */
  reviews: z.object({
    total: count,
    byStatus: z.array(z.object({ status: z.enum(REVIEW_STATUSES), count })),
    pending: count,
    reviewed: count,
  }),
});

export const proctoringSchema = z
  .object({
    generatedAt: z.iso.datetime(),
    timeZone: z.string(),
    range: reportingPeriodSchema,
    totals: proctoringCountsSchema,
    byEventType: z.array(z.object({ eventType: z.string(), incidents: count })),
    bySchool: z.array(
      z.object({
        schoolId: uuid,
        code: z.string().nullable(),
        name: z.string(),
        incidents: count,
        critical: count,
        attemptsWithIncidents: count,
        pendingReviews: count,
      }),
    ),
  })
  .meta({ id: 'OrganizationDashboardProctoring' });
export type ProctoringDto = z.infer<typeof proctoringSchema>;

// --- school drill-down ------------------------------------------------------------------------

export const schoolDashboardSchema = z
  .object({
    generatedAt: z.iso.datetime(),
    timeZone: z.string(),
    range: reportingPeriodSchema,
    school: z.object({
      id: uuid,
      code: z.string().nullable(),
      name: z.string(),
      city: z.string().nullable(),
      isActive: z.boolean(),
    }),
    students: studentStatusCountsSchema,
    registrations: z.object({ funnel: funnelSchema }),
    payments: paymentsSummarySchema.pick({ total: true, byStatus: true, byGroup: true }),
    performance: z.object({
      totals: participationSchema.extend({ exams: count }),
      averagePercentage: z.number().nullable(),
      byExam: examPerformanceSchema.shape.byExam,
    }),
    proctoring: proctoringCountsSchema,
  })
  .meta({ id: 'OrganizationSchoolDashboard' });
export type SchoolDashboardDto = z.infer<typeof schoolDashboardSchema>;
