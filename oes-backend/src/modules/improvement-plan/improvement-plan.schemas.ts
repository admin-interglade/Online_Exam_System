import { z } from 'zod';

import { pageMetaSchema, PAGINATION } from '../../common/http/pagination.js';

/** API contract of the improvement plan (docs/improvement-plan-api.md). Field names are camelCase. */

const instant = z.iso.datetime();
const priority = z.enum(['HIGH', 'MEDIUM']);
const difficulty = z.enum(['EASY', 'MEDIUM', 'HARD']);
const planStatus = z.enum(['ACTIVE', 'COMPLETED', 'SUPERSEDED', 'CANCELLED']);

// --- requests ----------------------------------------------------------------------------------

export const planQuerySchema = z.strictObject({ planId: z.uuid().optional() });
export type PlanQuery = z.output<typeof planQuerySchema>;

export const generateBodySchema = z.strictObject({ attemptId: z.uuid() });

export const materialsQuerySchema = z
  .strictObject({
    planId: z.uuid().optional(),
    topicId: z.uuid().optional(),
    difficulty: difficulty.optional(),
    page: z.coerce.number().int().min(1).default(PAGINATION.defaultPage),
    pageSize: z.coerce.number().int().min(1).max(PAGINATION.maxPageSize).optional(),
    /** An alias of `pageSize`. */
    limit: z.coerce.number().int().min(1).max(PAGINATION.maxPageSize).optional(),
  })
  .transform((query) => ({
    ...query,
    pageSize: query.pageSize ?? query.limit ?? PAGINATION.defaultPageSize,
  }));
export type MaterialsQuery = z.output<typeof materialsQuerySchema>;

export const progressHistoryQuerySchema = z.strictObject({
  planId: z.uuid().optional(),
  topicId: z.uuid().optional(),
});
export type ProgressHistoryQuery = z.output<typeof progressHistoryQuerySchema>;

export const materialParamsSchema = z.object({ materialId: z.uuid() });
export const practiceTestParamsSchema = z.object({ practiceTestId: z.uuid() });

/** Only these fields: scores, priorities and plan ids are never accepted from the student. */
export const activityBodySchema = z.strictObject({
  activityType: z.enum(['OPENED', 'STARTED', 'PROGRESS', 'COMPLETED']),
  progressPercentage: z.number().int().min(0).max(100).optional(),
});
export type ActivityBody = z.output<typeof activityBodySchema>;

export const noBodySchema = z.strictObject({});

// --- responses ---------------------------------------------------------------------------------

export const topicViewSchema = z.object({
  topicId: z.uuid().nullable(),
  sectionId: z.uuid().nullable(),
  topicName: z.string(),
  sectionName: z.string(),
  previousScore: z.number(),
  priority,
  targetScore: z.number(),
  currentScore: z.number().nullable(),
  progressPercentage: z.number().int(),
  status: z.enum(['IN_PROGRESS', 'ACHIEVED']),
  materialsCount: z.number().int(),
  practiceTestsCount: z.number().int(),
});
export type TopicView = z.output<typeof topicViewSchema>;

export const materialProgressSchema = z.object({
  state: z.enum(['NOT_STARTED', 'STARTED', 'COMPLETED']),
  viewed: z.boolean(),
  completed: z.boolean(),
  progressPercentage: z.number().int(),
});

export const materialRecommendationSchema = z.object({
  materialId: z.uuid(),
  title: z.string(),
  type: z.string(),
  topic: z.string(),
  difficulty: difficulty.nullable(),
  priority,
  reason: z.string(),
  downloadAllowed: z.boolean(),
  progress: materialProgressSchema,
});
export type MaterialRecommendation = z.output<typeof materialRecommendationSchema>;

export const practiceRecommendationSchema = z.object({
  practiceTestId: z.uuid(),
  title: z.string(),
  topic: z.string(),
  difficulty,
  questionCount: z.number().int(),
  durationMinutes: z.number().int(),
  bestScore: z.number().nullable(),
  attempts: z.number().int(),
  recommended: z.literal(true),
  status: z.enum(['RECOMMENDED', 'IN_PROGRESS', 'COMPLETED']),
});
export type PracticeRecommendation = z.output<typeof practiceRecommendationSchema>;

const examRef = z.object({ id: z.uuid(), title: z.string() });

export const planViewSchema = z.object({
  planId: z.uuid(),
  version: z.number().int(),
  status: planStatus,
  generatedAt: instant,
  lastRefreshedAt: instant.nullable(),
  sourceExam: examRef,
  sourceAttemptId: z.uuid(),
  overallScore: z.number(),
  targetScore: z.number(),
  headline: z.string(),
  note: z.string().nullable(),
  strengths: z.array(z.object({ sectionName: z.string(), scorePercentage: z.number() })),
  priorityTopics: z.array(topicViewSchema),
  recommendedMaterials: z.array(materialRecommendationSchema),
  practiceTests: z.array(practiceRecommendationSchema),
  progress: z.object({
    materialsViewed: z.number().int(),
    materialsTotal: z.number().int(),
    testsCompleted: z.number().int(),
    testsTotal: z.number().int(),
    overall: z.number().int(),
  }),
  reattempt: z.object({
    possible: z.boolean(),
    nextExamId: z.uuid().nullable(),
    nextExamStartsAt: instant.nullable(),
  }),
  unmappedTopics: z.array(z.string()),
});
export type PlanView = z.output<typeof planViewSchema>;

/** The plan view of a refresh: `refreshed` is false when nothing new changed it. */
export const refreshResultSchema = planViewSchema.extend({ refreshed: z.boolean() });

export const planSummarySchema = z.object({
  planId: z.uuid(),
  version: z.number().int(),
  status: planStatus,
  sourceAttemptId: z.uuid(),
  sourceExam: examRef,
  generatedAt: instant,
  overallScore: z.number(),
  overallProgress: z.number().int(),
});
export type PlanSummary = z.output<typeof planSummarySchema>;

export const generateResultSchema = z.object({
  planId: z.uuid(),
  status: planStatus,
  created: z.boolean(),
  priorityTopics: z.array(topicViewSchema),
  unmappedTopics: z.array(z.string()),
});
export type GenerateResult = z.output<typeof generateResultSchema>;

export const materialsResponseSchema = z.object({
  data: z.array(materialRecommendationSchema),
  meta: z.object({ pagination: pageMetaSchema }),
});

export const activityResultSchema = z.object({
  materialId: z.uuid(),
  progress: materialProgressSchema,
});

export const startPracticeResultSchema = z.object({
  attemptId: z.uuid(),
  practiceTestId: z.uuid(),
  questionCount: z.number().int(),
  durationMinutes: z.number().int(),
  resumed: z.boolean(),
  startedAt: z.string(),
});

export const progressSchema = z.object({
  practice: z.object({
    testsCompleted: z.number().int(),
    latestScore: z.number().nullable(),
    bestScore: z.number().nullable(),
    averageScore: z.number().nullable(),
    improvement: z.number().nullable(),
  }),
  materials: z.object({
    viewed: z.number().int(),
    completed: z.number().int(),
    totalRecommended: z.number().int(),
  }),
  topics: z.array(topicViewSchema),
  overall: z.object({
    materials: z.number().int(),
    practice: z.number().int(),
    topicImprovement: z.number().int(),
    overall: z.number().int(),
  }),
});
export type ProgressView = z.output<typeof progressSchema>;

export const progressHistoryItemSchema = z.object({
  date: instant,
  topic: z.string(),
  topicId: z.uuid().nullable(),
  score: z.number(),
  practiceTestId: z.uuid(),
});
