import { z } from 'zod';

import { pageMetaSchema, PAGINATION } from '../../common/http/pagination.js';

import {
  FLAG_SEVERITIES,
  REASON_MAX_LENGTH,
  REASON_MIN_LENGTH,
  REVIEW_STATUSES,
} from './result-review.rules.js';
import {
  LEADERBOARD_STEP_STATUSES,
  PUBLICATION_SCOPES,
  PUBLICATION_STATUSES,
  REVIEW_DECISIONS,
} from './result-review.tables.js';

/** Request and response DTOs of docs/result-review-api.md. */

export const examParamsSchema = z.object({ examId: z.uuid() });
export const attemptParamsSchema = z.object({ attemptId: z.uuid() });

const QUALIFICATION = ['PENDING_RANKING', 'QUALIFIED', 'NOT_QUALIFIED'] as const;
const nullableDate = z.string().nullable();
const percentageQuery = z.coerce.number().min(0).max(100).optional();

// --- review list ------------------------------------------------------------------------------

export const reviewListQuerySchema = z
  .object({
    status: z.enum(REVIEW_STATUSES).optional(),
    categoryId: z.uuid().optional(),
    schoolId: z.uuid().optional(),
    flagged: z.enum(['true', 'false']).optional(),
    severity: z.enum(FLAG_SEVERITIES).optional(),
    qualificationStatus: z.enum(QUALIFICATION).optional(),
    minPercentage: percentageQuery,
    maxPercentage: percentageQuery,
    /** Student name or email (contains, case-insensitive), or a full attempt id. */
    search: z.string().trim().max(100).optional(),
    attemptId: z.uuid().optional(),
    page: z.coerce.number().int().min(1).default(PAGINATION.defaultPage),
    pageSize: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.maxPageSize)
      .default(PAGINATION.defaultPageSize),
  })
  .refine(
    (query) =>
      query.minPercentage === undefined ||
      query.maxPercentage === undefined ||
      query.minPercentage <= query.maxPercentage,
    { path: ['minPercentage'], error: 'The minimum must not be above the maximum.' },
  );
export type ReviewListQuery = z.infer<typeof reviewListQuerySchema>;

export const reviewItemSchema = z
  .object({
    attemptId: z.uuid(),
    resultId: z.uuid().nullable(),
    studentId: z.uuid(),
    studentName: z.string(),
    schoolId: z.uuid().nullable(),
    schoolName: z.string().nullable(),
    categoryId: z.uuid().nullable(),
    category: z.string().nullable(),
    score: z.number().nullable(),
    maximumMarks: z.number().nullable(),
    percentage: z.number().nullable(),
    result: z.enum(['PASS', 'FAIL']).nullable(),
    qualificationStatus: z.enum(QUALIFICATION).nullable(),
    reviewStatus: z.enum(REVIEW_STATUSES),
    proctoringFlags: z.number().int(),
    highestSeverity: z.enum(FLAG_SEVERITIES).nullable(),
    needsReview: z.boolean(),
    submittedAt: nullableDate,
  })
  .meta({ id: 'ResultReviewItem' });
export type ReviewItemDto = z.infer<typeof reviewItemSchema>;

export const reviewListSchema = z
  .object({ items: reviewItemSchema.array(), pagination: pageMetaSchema })
  .meta({ id: 'ResultReviewList' });

const optionSchema = z.object({ id: z.uuid(), name: z.string(), count: z.number().int() });
export const reviewOptionsSchema = z
  .object({ categories: optionSchema.array(), schools: optionSchema.array() })
  .meta({ id: 'ResultReviewOptions' });

// --- summary ----------------------------------------------------------------------------------

const publicationSummarySchema = z.object({
  publicationId: z.uuid(),
  status: z.enum(PUBLICATION_STATUSES),
  scope: z.enum(PUBLICATION_SCOPES),
  categoryIds: z.uuid().array(),
  publicationVersion: z.number().int().nullable(),
  scheduledAt: nullableDate,
  publishedAt: nullableDate,
});

export const reviewSummarySchema = z
  .object({
    examId: z.uuid(),
    examTitle: z.string(),
    examLevel: z.string(),
    levelName: z.string(),
    examCycle: z.string().nullable(),
    totalAttempts: z.number().int(),
    evaluatedAttempts: z.number().int(),
    pendingEvaluation: z.number().int(),
    eligibleResults: z.number().int(),
    publishedResults: z.number().int(),
    flaggedAttempts: z.number().int(),
    pendingReview: z.number().int(),
    withheldAttempts: z.number().int(),
    disqualifiedAttempts: z.number().int(),
    statistics: z.object({
      passCount: z.number().int(),
      failCount: z.number().int(),
      passPercentage: z.number().nullable(),
      averageScore: z.number().nullable(),
      highestScore: z.number().nullable(),
      lowestScore: z.number().nullable(),
    }),
    scoreDistribution: z.object({ range: z.string(), count: z.number().int() }).array(),
    /** Where the exam stands: IN_REVIEW, READY_TO_PUBLISH, SCHEDULED, PARTIALLY_PUBLISHED, PUBLISHED. */
    stage: z.enum([
      'AWAITING_EVALUATION',
      'IN_REVIEW',
      'READY_TO_PUBLISH',
      'SCHEDULED',
      'PARTIALLY_PUBLISHED',
      'PUBLISHED',
    ]),
    latestPublication: publicationSummarySchema.nullable(),
  })
  .meta({ id: 'ResultReviewSummary' });
export type ReviewSummaryDto = z.infer<typeof reviewSummarySchema>;

// --- attempt detail ---------------------------------------------------------------------------

export const attemptReviewSchema = z
  .object({
    attemptId: z.uuid(),
    resultId: z.uuid().nullable(),
    exam: z.object({
      examId: z.uuid(),
      title: z.string(),
      level: z.string(),
      levelName: z.string(),
    }),
    student: z.object({
      studentId: z.uuid(),
      name: z.string(),
      email: z.string().nullable(),
      schoolName: z.string().nullable(),
      category: z.string().nullable(),
    }),
    attempt: z.object({
      attemptNumber: z.number().int(),
      status: z.string(),
      startedAt: z.string(),
      submittedAt: nullableDate,
      submissionType: z.string().nullable(),
    }),
    result: z
      .object({
        score: z.number(),
        maximumMarks: z.number(),
        percentage: z.number(),
        result: z.enum(['PASS', 'FAIL']),
        qualificationStatus: z.enum(QUALIFICATION),
        nextLevel: z.string().nullable(),
        evaluationVersion: z.number().int(),
        evaluatedAt: z.string(),
        resultStatus: z.enum(['PROVISIONAL', 'PUBLISHED', 'WITHHELD']),
        publishedAt: nullableDate,
        sections: z
          .object({
            position: z.number().int(),
            name: z.string(),
            score: z.number(),
            maximumMarks: z.number(),
            percentage: z.number(),
            correct: z.number().int(),
            incorrect: z.number().int(),
            unanswered: z.number().int(),
          })
          .array(),
      })
      .nullable(),
    evaluationStatus: z.enum(['PENDING', 'COMPLETED', 'FAILED', 'NOT_APPLICABLE']),
    reviewStatus: z.enum(REVIEW_STATUSES),
    allowedDecisions: z.enum(REVIEW_DECISIONS).array(),
    proctoring: z.object({
      flagCount: z.number().int(),
      needsReview: z.boolean(),
      flaggedByRules: z.boolean(),
      flaggedAt: nullableDate,
      integrityScore: z.number().nullable(),
      highestSeverity: z.enum(FLAG_SEVERITIES).nullable(),
      countsByType: z.object({ type: z.string(), count: z.number().int() }).array(),
      /** WARNING and CRITICAL events, newest last, at most `FLAG_LIMIT`. */
      flags: z
        .object({
          eventId: z.uuid(),
          type: z.string(),
          severity: z.enum(FLAG_SEVERITIES),
          occurredAt: z.string(),
        })
        .array(),
      flagsTruncated: z.boolean(),
      /** Snapshots and event details are served by the proctoring review endpoints (audited). */
      evidenceAvailable: z.boolean(),
    }),
    history: z
      .object({
        reviewId: z.uuid(),
        decision: z.enum(REVIEW_DECISIONS),
        reason: z.string().nullable(),
        previousStatus: z.string(),
        newStatus: z.string(),
        reviewerId: z.uuid(),
        reviewerName: z.string().nullable(),
        createdAt: z.string(),
      })
      .array(),
  })
  .meta({ id: 'ResultAttemptReview' });
export type AttemptReviewDto = z.infer<typeof attemptReviewSchema>;

export const reviewDecisionBodySchema = z
  .strictObject({
    decision: z.enum(REVIEW_DECISIONS),
    reason: z.string().trim().max(REASON_MAX_LENGTH).optional(),
  })
  .superRefine((body, ctx) => {
    const reason = body.reason ?? '';
    if (body.decision !== 'APPROVE' && reason.length < REASON_MIN_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: `Give a reason of at least ${String(REASON_MIN_LENGTH)} characters.`,
      });
    }
  })
  .meta({ id: 'ResultReviewDecision' });
export type ReviewDecisionBody = z.infer<typeof reviewDecisionBodySchema>;

export const reviewDecisionResultSchema = z
  .object({
    attemptId: z.uuid(),
    reviewId: z.uuid(),
    decision: z.enum(REVIEW_DECISIONS),
    previousStatus: z.enum(REVIEW_STATUSES),
    reviewStatus: z.enum(REVIEW_STATUSES),
    allowedDecisions: z.enum(REVIEW_DECISIONS).array(),
    /** True when the ranking population changed and a ranking run was queued. */
    rankingRecalculationQueued: z.boolean(),
    reviewedAt: z.string(),
  })
  .meta({ id: 'ResultReviewDecisionResult' });

// --- publication ------------------------------------------------------------------------------

const categoryIdsSchema = z.array(z.uuid()).min(1).max(100);

/**
 * `{ scope, categoryIds?, publishAt? }`. `publishAt` in the future makes it a schedule (same as
 * POST …/publication-schedule). `{ "confirm": true }` alone is the earlier contract and means
 * the whole exam, now.
 */
export const publishBodySchema = z
  .strictObject({
    scope: z.enum(PUBLICATION_SCOPES).optional(),
    categoryIds: categoryIdsSchema.optional(),
    publishAt: z.iso.datetime({ offset: true }).nullable().optional(),
    confirm: z.literal(true).optional(),
  })
  .superRefine((body, ctx) => {
    if (body.scope === undefined && body.confirm !== true) {
      ctx.addIssue({ code: 'custom', path: ['scope'], message: 'Choose what to publish.' });
    }
    if (body.scope === 'CATEGORY' && !body.categoryIds?.length) {
      ctx.addIssue({ code: 'custom', path: ['categoryIds'], message: 'Choose the categories.' });
    }
    if (body.scope !== 'CATEGORY' && body.categoryIds !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['categoryIds'],
        message: 'Categories are only for scope CATEGORY.',
      });
    }
  })
  .meta({ id: 'PublishExamResults' });
export type PublishBody = z.infer<typeof publishBodySchema>;

export const scheduleBodySchema = z
  .strictObject({
    scope: z.enum(PUBLICATION_SCOPES),
    categoryIds: categoryIdsSchema.optional(),
    publishAt: z.iso.datetime({ offset: true }),
  })
  .superRefine((body, ctx) => {
    if (body.scope === 'CATEGORY' && !body.categoryIds?.length) {
      ctx.addIssue({ code: 'custom', path: ['categoryIds'], message: 'Choose the categories.' });
    }
    if (body.scope !== 'CATEGORY' && body.categoryIds !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['categoryIds'],
        message: 'Categories are only for scope CATEGORY.',
      });
    }
  })
  .meta({ id: 'SchedulePublication' });
export type ScheduleBody = z.infer<typeof scheduleBodySchema>;

export const readinessQuerySchema = z.object({
  scope: z.enum(PUBLICATION_SCOPES).default('ALL'),
  /** Comma-separated category ids (scope CATEGORY). */
  categoryIds: z
    .string()
    .max(4000)
    .optional()
    .transform((value, ctx) => {
      if (!value) return [];
      const ids = value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      for (const id of ids) {
        if (!z.uuid().safeParse(id).success) {
          ctx.addIssue({ code: 'custom', message: `"${id}" is not a category id.` });
          return z.NEVER;
        }
      }
      return [...new Set(ids)];
    }),
});
export type ReadinessQuery = z.infer<typeof readinessQuerySchema>;

export const readinessSchema = z
  .object({
    examId: z.uuid(),
    scope: z.enum(PUBLICATION_SCOPES),
    categoryIds: z.uuid().array(),
    ready: z.boolean(),
    blockers: z.string().array(),
    counts: z.object({
      total: z.number().int(),
      pendingEvaluation: z.number().int(),
      pendingReview: z.number().int(),
      toPublish: z.number().int(),
      alreadyPublished: z.number().int(),
      withheld: z.number().int(),
      disqualified: z.number().int(),
    }),
    /** A publication already waiting to run for this exam (only one at a time). */
    scheduled: publicationSummarySchema.nullable(),
  })
  .meta({ id: 'PublicationReadiness' });
export type ReadinessDto = z.infer<typeof readinessSchema>;

export const publicationSchema = z
  .object({
    publicationId: z.uuid().nullable(),
    examId: z.uuid(),
    status: z.enum([...PUBLICATION_STATUSES, 'NOT_PUBLISHED']),
    scope: z.enum(PUBLICATION_SCOPES).nullable(),
    categoryIds: z.uuid().array(),
    scheduledAt: nullableDate,
    publishedAt: nullableDate,
    publicationVersion: z.number().int().nullable(),
    eligibleCount: z.number().int(),
    publishedCount: z.number().int(),
    withheldCount: z.number().int(),
    disqualifiedCount: z.number().int(),
    failure: z.object({ code: z.string(), message: z.string() }).nullable(),
    leaderboard: z.object({
      status: z.enum(LEADERBOARD_STEP_STATUSES),
      rankingVersion: z.number().int().nullable(),
      message: z.string().nullable(),
    }),
    notifications: z.object({ sent: z.number().int(), pending: z.number().int() }),
    /** True when nothing was left to publish, so no new version was created. */
    alreadyPublished: z.boolean(),
    /** Earlier contract (`POST …/results/publish` with `{ confirm: true }`). */
    published: z.number().int(),
  })
  .meta({ id: 'ResultPublication' });
export type PublicationDto = z.infer<typeof publicationSchema>;

export const publicationStatusSchema = z
  .object({
    examId: z.uuid(),
    /** The latest publication, scheduled or done; status NOT_PUBLISHED when none exists. */
    current: publicationSchema,
    /** A pending schedule (also `current` when it is the latest). */
    scheduled: publicationSchema.nullable(),
    history: publicationSchema.array(),
    totals: z.object({
      eligibleCount: z.number().int(),
      publishedCount: z.number().int(),
      withheldCount: z.number().int(),
      disqualifiedCount: z.number().int(),
    }),
  })
  .meta({ id: 'ResultPublicationStatus' });
export type PublicationStatusDto = z.infer<typeof publicationStatusSchema>;
