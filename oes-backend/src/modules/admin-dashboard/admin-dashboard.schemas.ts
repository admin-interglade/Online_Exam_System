import { z } from 'zod';

/**
 * Portal Admin dashboard DTOs. One endpoint per widget so each widget loads, fails and retries on
 * its own. Counts are integers; money is a decimal string with its ISO-4217 currency.
 */

const count = z.number().int().min(0);
const day = z.iso.date();

export const reportingPeriodSchema = z
  .object({
    from: day.describe('First day, inclusive (organization time zone)'),
    to: day.describe('Last day, inclusive (organization time zone)'),
  })
  .meta({ id: 'DashboardReportingPeriod' });

/** `?from=YYYY-MM-DD&to=YYYY-MM-DD`: both or neither (default: the current week). */
export const periodQuerySchema = z.strictObject({
  from: day.optional(),
  to: day.optional(),
});
export type PeriodQuery = z.infer<typeof periodQuerySchema>;

// --- overview ---------------------------------------------------------------------------------

export const WIDGETS = [
  'students',
  'registrations',
  'payments',
  'exams',
  'proctoring',
  'bulkUploads',
  'systemAlerts',
] as const;

export const widgetAvailabilitySchema = z.object({
  available: z.boolean(),
  /** Why a widget is unavailable; `null` when available. */
  reason: z.enum(['NOT_IMPLEMENTED']).nullable(),
  /** Widgets that accept `?from&to`. */
  supportsDateRange: z.boolean(),
});

export const dashboardOverviewSchema = z
  .object({
    generatedAt: z.iso.datetime(),
    /** IANA time zone every reporting day is counted in. */
    timeZone: z.string(),
    today: reportingPeriodSchema,
    currentWeek: reportingPeriodSchema,
    maxRangeDays: z.number().int(),
    widgets: z.record(z.enum(WIDGETS), widgetAvailabilitySchema),
  })
  .meta({ id: 'DashboardOverview' });
export type DashboardOverviewDto = z.infer<typeof dashboardOverviewSchema>;

// --- schools and students ---------------------------------------------------------------------

export const studentsSummaryQuerySchema = z.strictObject({
  /** How many schools to list in `bySchool` (most students first). */
  schoolLimit: z.coerce.number().int().min(1).max(50).default(10),
});
export type StudentsSummaryQuery = z.infer<typeof studentsSummaryQuerySchema>;

export const studentsSummarySchema = z
  .object({
    generatedAt: z.iso.datetime(),
    schools: z.object({ total: count, active: count }),
    students: z.object({
      total: count,
      /** Students whose age and grade matched no single category (awaiting an admin). */
      pendingCategoryReview: count,
      /** Students who typed a school name instead of choosing a registered school. */
      atUnlistedSchool: count,
      byAccountStatus: z.array(z.object({ status: z.string(), count })),
    }),
    /** Every category (empty ones too), in priority order. Their counts + pendingCategoryReview = total. */
    byCategory: z.array(
      z.object({
        categoryId: z.uuid(),
        code: z.string(),
        name: z.string(),
        isActive: z.boolean(),
        count,
      }),
    ),
    bySchool: z.object({
      items: z.array(
        z.object({
          schoolId: z.uuid(),
          name: z.string(),
          city: z.string().nullable(),
          isActive: z.boolean(),
          count,
        }),
      ),
      /** Registered schools not listed in `items`. */
      remainingSchools: count,
      /** Students at those remaining schools. */
      remainingStudents: count,
    }),
  })
  .meta({ id: 'DashboardStudentsSummary' });
export type StudentsSummaryDto = z.infer<typeof studentsSummarySchema>;

// --- registrations ----------------------------------------------------------------------------

const periodCountsSchema = z.object({ today: count, currentWeek: count, inRange: count });

export const registrationsSummarySchema = z
  .object({
    generatedAt: z.iso.datetime(),
    timeZone: z.string(),
    today: reportingPeriodSchema,
    currentWeek: reportingPeriodSchema,
    range: reportingPeriodSchema,
    /** New student accounts, by `student_profiles.created_at`. */
    studentRegistrations: periodCountsSchema,
    /** Exam enrolments, by `exam_registrations.created_at` (every status, cancelled included). */
    examRegistrations: periodCountsSchema.extend({
      inRangeByStatus: z.array(z.object({ status: z.string(), count })),
    }),
    /** One entry per day of the range, zeros included. */
    daily: z.array(z.object({ date: day, studentRegistrations: count, examRegistrations: count })),
  })
  .meta({ id: 'DashboardRegistrationsSummary' });
export type RegistrationsSummaryDto = z.infer<typeof registrationsSummarySchema>;

// --- payments ---------------------------------------------------------------------------------

export const PAYMENT_GROUPS = ['PAID', 'PENDING', 'UNSUCCESSFUL', 'REFUNDED'] as const;
export type PaymentGroup = (typeof PAYMENT_GROUPS)[number];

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
    /** The same payments summed per group: each payment is in exactly one group. */
    byGroup: z.array(
      z.object({
        group: z.enum(PAYMENT_GROUPS),
        statuses: z.array(z.string()),
        count,
        amounts: z.array(moneySchema),
      }),
    ),
  })
  .meta({ id: 'DashboardPaymentsSummary' });
export type PaymentsSummaryDto = z.infer<typeof paymentsSummarySchema>;

// --- exams ------------------------------------------------------------------------------------

export const examsSummaryQuerySchema = z.strictObject({
  /** Exams listed per phase (soonest first). */
  limit: z.coerce.number().int().min(1).max(50).default(5),
});
export type ExamsSummaryQuery = z.infer<typeof examsSummaryQuerySchema>;

const dashboardExamSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  title: z.string(),
  status: z.string(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime().nullable(),
  durationMinutes: z.number().int(),
  categoryName: z.string(),
  levelName: z.string(),
  confirmedRegistrations: count,
  attempts: z.object({
    total: count,
    inProgress: count,
    /** SUBMITTED, AUTO_SUBMITTED and FORCED_SUBMITTED. */
    submitted: count,
    abandoned: count,
    disqualified: count,
  }),
});

export const examsSummarySchema = z
  .object({
    generatedAt: z.iso.datetime(),
    live: z.object({ total: count, items: z.array(dashboardExamSchema) }),
    upcoming: z.object({ total: count, items: z.array(dashboardExamSchema) }),
  })
  .meta({ id: 'DashboardExamsSummary' });
export type ExamsSummaryDto = z.infer<typeof examsSummarySchema>;
export type DashboardExamDto = z.infer<typeof dashboardExamSchema>;

// --- proctoring -------------------------------------------------------------------------------

export const proctoringSummarySchema = z
  .object({
    generatedAt: z.iso.datetime(),
    /** Flagged snapshots whose review is still PENDING. */
    pendingReview: count,
    attemptsAffected: count,
    examsAffected: count,
    oldestPendingAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'DashboardProctoringSummary' });
export type ProctoringSummaryDto = z.infer<typeof proctoringSummarySchema>;
