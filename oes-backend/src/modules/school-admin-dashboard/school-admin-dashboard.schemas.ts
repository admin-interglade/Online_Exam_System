import { z } from 'zod';

import { PAYMENT_GROUPS, reportingPeriodSchema } from '../admin-dashboard/index.js';

/**
 * School Admin dashboard DTOs. One endpoint per widget so each widget loads, fails and retries
 * on its own. Every figure is about the caller's school (from the session); no request accepts a
 * school id. Counts are integers, rates are percentages with one decimal (`null` = nothing to
 * divide by), money is a decimal string with its ISO-4217 currency.
 *
 * Query objects are strict: an unknown parameter (including `schoolId`) is a 400.
 */

const count = z.number().int().min(0);
const day = z.iso.date();
const percentage = z.number().min(0).max(100);

// --- filters ----------------------------------------------------------------------------------

const grade = z.coerce.number().int().min(1).max(12);
const period = { from: day.optional(), to: day.optional() };

export const FILTERS = ['period', 'grade', 'categoryId', 'examLevelId', 'examId'] as const;
export type DashboardFilter = (typeof FILTERS)[number];

/** `/overview` takes no parameters; any (including `schoolId`) is a 400. */
export const overviewQuerySchema = z.strictObject({});

export const studentsQuerySchema = z.strictObject({
  grade: grade.optional(),
  categoryId: z.uuid().optional(),
});
export type StudentsQuery = z.infer<typeof studentsQuerySchema>;

export const paymentsQuerySchema = z.strictObject({
  ...period,
  grade: grade.optional(),
  categoryId: z.uuid().optional(),
});
export type PaymentsQuery = z.infer<typeof paymentsQuerySchema>;

export const examsQuerySchema = z.strictObject({
  categoryId: z.uuid().optional(),
  examLevelId: z.uuid().optional(),
  /** Exams listed per phase (soonest upcoming first, latest completed first). */
  limit: z.coerce.number().int().min(1).max(50).default(5),
});
export type ExamsQuery = z.infer<typeof examsQuerySchema>;

export const performanceQuerySchema = z.strictObject({
  ...period,
  grade: grade.optional(),
  categoryId: z.uuid().optional(),
  examLevelId: z.uuid().optional(),
  examId: z.uuid().optional(),
});
export type PerformanceQuery = z.infer<typeof performanceQuerySchema>;

export const topPerformersQuerySchema = performanceQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export type TopPerformersQuery = z.infer<typeof topPerformersQuerySchema>;

/** Grade is deliberately absent: other schools' students are never filtered individually. */
export const rankingQuerySchema = z.strictObject({
  ...period,
  categoryId: z.uuid().optional(),
  examLevelId: z.uuid().optional(),
  examId: z.uuid().optional(),
});
export type RankingQuery = z.infer<typeof rankingQuerySchema>;

// --- overview ---------------------------------------------------------------------------------

export const WIDGETS = [
  'students',
  'payments',
  'exams',
  'performance',
  'topPerformers',
  'ranking',
  'bulkUploads',
] as const;
export type WidgetId = (typeof WIDGETS)[number];

export const widgetAvailabilitySchema = z.object({
  available: z.boolean(),
  /** Why a widget is unavailable; `null` when available. */
  reason: z.enum(['NOT_IMPLEMENTED']).nullable(),
  /** The dashboard filters this widget's endpoint accepts. */
  filters: z.array(z.enum(FILTERS)),
});

const optionSchema = z.object({ id: z.uuid(), name: z.string(), isActive: z.boolean() });

export const overviewSchema = z
  .object({
    generatedAt: z.iso.datetime(),
    /** The caller's school, from the session. */
    school: z.object({
      id: z.uuid(),
      code: z.string().nullable(),
      name: z.string(),
      city: z.string().nullable(),
    }),
    /** IANA time zone every reporting day is counted in. */
    timeZone: z.string(),
    today: day,
    /** Used by period-filtered widgets when no `from`/`to` is sent: the last 365 days. */
    defaultPeriod: reportingPeriodSchema,
    maxRangeDays: z.number().int(),
    widgets: z.record(z.enum(WIDGETS), widgetAvailabilitySchema),
    filterOptions: z.object({
      /** Grades that the school's students are in. */
      grades: z.array(z.number().int()),
      categories: z.array(optionSchema),
      examLevels: z.array(optionSchema.extend({ sequence: z.number().int() })),
      /** Exams the school's students registered for (latest first, at most 200). */
      exams: z.array(
        z.object({
          id: z.uuid(),
          code: z.string(),
          title: z.string(),
          examLevelId: z.uuid(),
          categoryId: z.uuid(),
          startsAt: z.iso.datetime().nullable(),
        }),
      ),
    }),
  })
  .meta({ id: 'SchoolDashboardOverview' });
export type OverviewDto = z.infer<typeof overviewSchema>;

// --- students ---------------------------------------------------------------------------------

export const studentsSummarySchema = z
  .object({
    generatedAt: z.iso.datetime(),
    /** Students currently at the school (any account status), after the filters. */
    total: count,
    byAccountStatus: z.array(z.object({ status: z.string(), count })),
    /** Grades with at least one student, lowest first. Sum = total. */
    byGrade: z.array(z.object({ grade: z.number().int(), count })),
    /** Every category of the organization (empty ones too), in priority order. */
    byCategory: z.array(
      z.object({
        categoryId: z.uuid(),
        code: z.string(),
        name: z.string(),
        isActive: z.boolean(),
        count,
      }),
    ),
    /** Students without a category yet. byCategory counts + this = total. */
    pendingCategoryReview: count,
  })
  .meta({ id: 'SchoolDashboardStudents' });
export type StudentsSummaryDto = z.infer<typeof studentsSummarySchema>;

// --- payments ---------------------------------------------------------------------------------

const moneySchema = z.object({ currency: z.string(), amount: z.string() });

export const paymentsSummarySchema = z
  .object({
    generatedAt: z.iso.datetime(),
    timeZone: z.string(),
    /** Payments created (initiated) in this period, by `payments.created_at`. */
    range: reportingPeriodSchema,
    total: count,
    /** Every status the system uses, zeros included, each in exactly one group. */
    byStatus: z.array(
      z.object({
        status: z.string(),
        group: z.enum(PAYMENT_GROUPS),
        count,
        amounts: z.array(moneySchema),
      }),
    ),
    byGroup: z.array(
      z.object({
        group: z.enum(PAYMENT_GROUPS),
        statuses: z.array(z.string()),
        count,
        amounts: z.array(moneySchema),
      }),
    ),
  })
  .meta({ id: 'SchoolDashboardPayments' });
export type PaymentsSummaryDto = z.infer<typeof paymentsSummarySchema>;

// --- exams ------------------------------------------------------------------------------------

const examSchema = z.object({
  examId: z.uuid(),
  code: z.string(),
  title: z.string(),
  status: z.string(),
  /** UPCOMING (not started), LIVE (window open now) or COMPLETED (window ended). */
  phase: z.enum(['UPCOMING', 'LIVE', 'COMPLETED']),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime().nullable(),
  examLevelId: z.uuid(),
  levelName: z.string(),
  categoryId: z.uuid(),
  categoryName: z.string(),
  /** The school's CONFIRMED registrations: students entitled to sit the exam. */
  expectedParticipants: count,
  /** The school's registrations still waiting for payment. */
  pendingPayment: count,
  /** ACTIVE students of the school in the exam's category (registered or not). */
  eligibleStudents: count,
});
export type DashboardExamDto = z.infer<typeof examSchema>;

export const examsSummarySchema = z
  .object({
    generatedAt: z.iso.datetime(),
    upcoming: z.object({ total: count, items: z.array(examSchema) }),
    completed: z.object({ total: count, items: z.array(examSchema) }),
  })
  .meta({ id: 'SchoolDashboardExams' });
export type ExamsSummaryDto = z.infer<typeof examsSummarySchema>;

// --- attendance and pass rates ----------------------------------------------------------------

const performanceCounts = {
  /** The school's CONFIRMED registrations. */
  registered: count,
  /** Of those, students who started at least one attempt. */
  attended: count,
  attendanceRate: percentage.nullable(),
  /** Of the registered, students with at least one PUBLISHED result. */
  resultsPublished: count,
  /** Of those, students with a published PASS. */
  passed: count,
  passRate: percentage.nullable(),
};

export const performanceSummarySchema = z
  .object({
    generatedAt: z.iso.datetime(),
    timeZone: z.string(),
    /** Exams that started in this period (and have started by now). */
    range: reportingPeriodSchema,
    totals: z.object({ exams: count, ...performanceCounts }),
    byExam: z.array(
      z.object({
        examId: z.uuid(),
        code: z.string(),
        title: z.string(),
        startsAt: z.iso.datetime(),
        examLevelId: z.uuid(),
        levelName: z.string(),
        categoryName: z.string(),
        ...performanceCounts,
      }),
    ),
    byLevel: z.array(
      z.object({
        examLevelId: z.uuid(),
        levelName: z.string(),
        sequence: z.number().int(),
        exams: count,
        ...performanceCounts,
      }),
    ),
  })
  .meta({ id: 'SchoolDashboardPerformance' });
export type PerformanceSummaryDto = z.infer<typeof performanceSummarySchema>;

// --- top performers ---------------------------------------------------------------------------

export const topPerformersSchema = z
  .object({
    generatedAt: z.iso.datetime(),
    timeZone: z.string(),
    range: reportingPeriodSchema,
    /** Students with at least one published result matching the filters. */
    totalStudents: count,
    items: z.array(
      z.object({
        /** Position in the school: competition ranking by percentage (ties share a rank). */
        schoolRank: z.number().int().min(1),
        studentId: z.uuid(),
        studentName: z.string(),
        grade: z.number().int(),
        categoryName: z.string().nullable(),
        examId: z.uuid(),
        examTitle: z.string(),
        levelName: z.string(),
        percentage,
        marksObtained: z.number(),
        totalMarks: z.number(),
        outcome: z.string(),
        /** Organization-wide rank in that exam, as stored when results were published. */
        examRank: z.number().int().nullable(),
      }),
    ),
  })
  .meta({ id: 'SchoolDashboardTopPerformers' });
export type TopPerformersDto = z.infer<typeof topPerformersSchema>;

// --- school ranking ---------------------------------------------------------------------------

export const rankingSchema = z
  .object({
    generatedAt: z.iso.datetime(),
    timeZone: z.string(),
    range: reportingPeriodSchema,
    criteria: z.object({
      metric: z.literal('AVERAGE_BEST_PERCENTAGE'),
      description: z.string(),
      /** Schools with fewer results are not ranked. */
      minimumResults: z.number().int(),
      tieRule: z.literal('SHARED_RANK'),
    }),
    /** Only the caller's school. Other schools appear only inside the aggregates below. */
    school: z.object({
      status: z.enum(['RANKED', 'NO_RESULTS', 'TOO_FEW_RESULTS']),
      rank: z.number().int().min(1).nullable(),
      averagePercentage: percentage.nullable(),
      results: count,
      passRate: percentage.nullable(),
    }),
    /** Active schools that met `minimumResults`. */
    rankedSchools: count,
    /** Active schools with at least one result (ranked or not). */
    participatingSchools: count,
    /** Mean of every counted result in the organization (all participating schools). */
    organizationAveragePercentage: percentage.nullable(),
  })
  .meta({ id: 'SchoolDashboardRanking' });
export type RankingDto = z.infer<typeof rankingSchema>;
