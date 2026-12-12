import { z } from 'zod';

export const examParamsSchema = z.object({ examId: z.uuid() });
export const attemptParamsSchema = z.object({ attemptId: z.uuid() });

const nullableDate = z.string().nullable();

// --- admin ----------------------------------------------------------------------------------

export const reEvaluateBodySchema = z
  .strictObject({
    answerKeyVersion: z.number().int().min(2).max(100_000),
    reason: z.string().trim().min(5).max(500),
    scope: z.enum(['ALL_ATTEMPTS', 'AFFECTED_QUESTIONS']),
    questionIds: z.array(z.uuid()).min(1).max(200).optional(),
  })
  .meta({ id: 'ReEvaluateExam' });

export const reEvaluateResultSchema = z
  .object({
    reEvaluationJobId: z.uuid(),
    examId: z.uuid(),
    attemptsQueued: z.number().int(),
    answerKeyVersion: z.number().int(),
    status: z.enum(['QUEUED', 'COMPLETED']),
  })
  .meta({ id: 'ReEvaluateExamResult' });

export const publishBodySchema = z
  .strictObject({ confirm: z.literal(true) })
  .meta({ id: 'PublishResults' });
export const publishResultSchema = z
  .object({ examId: z.uuid(), published: z.number().int(), publishedAt: z.string() })
  .meta({ id: 'PublishResultsResult' });

export const retryResultSchema = z
  .object({ retried: z.number().int() })
  .meta({ id: 'RetryFailedResult' });
export const rankingQueuedSchema = z
  .object({ rankingRunId: z.uuid(), status: z.literal('QUEUED') })
  .meta({ id: 'RankingQueued' });

const queueSchema = z.object({
  queued: z.number().int(),
  processing: z.number().int(),
  retrying: z.number().int(),
  failed: z.number().int(),
  completed: z.number().int(),
  cancelled: z.number().int(),
  oldestQueuedAgeSeconds: z.number().int().nullable(),
  avgProcessingMs: z.number().int().nullable(),
});

export const evaluationStatusSchema = z
  .object({
    examId: z.uuid(),
    answerKeyVersion: z.number().int(),
    submittedAttempts: z.number().int(),
    evaluation: z.object({
      queued: z.number().int(),
      processing: z.number().int(),
      retrying: z.number().int(),
      failed: z.number().int(),
      completed: z.number().int(),
    }),
    ranking: z
      .object({
        status: z.enum(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED']),
        computedAt: nullableDate,
        population: z.number().int(),
      })
      .nullable(),
    published: z.object({ count: z.number().int(), publishedAt: nullableDate }),
    pendingPublication: z.number().int(),
    readyToPublish: z.boolean(),
    blockers: z.array(z.string()),
    reEvaluations: z.array(
      z.object({
        reEvaluationId: z.uuid(),
        answerKeyVersion: z.number().int(),
        reason: z.string(),
        scope: z.enum(['ALL_ATTEMPTS', 'AFFECTED_QUESTIONS']),
        status: z.string(),
        attemptsQueued: z.number().int(),
        completedCount: z.number().int(),
        failedCount: z.number().int(),
        requestedAt: z.string(),
        completedAt: nullableDate,
      }),
    ),
    failedJobs: z.array(
      z.object({
        jobId: z.uuid(),
        attemptId: z.uuid(),
        errorCode: z.string().nullable(),
        errorMessage: z.string().nullable(),
        attempts: z.number().int(),
        lastAttemptAt: nullableDate,
      }),
    ),
    queue: queueSchema,
  })
  .meta({ id: 'ExamEvaluationStatus' });

// --- student --------------------------------------------------------------------------------

const waiting = z.object({
  attemptId: z.uuid(),
  evaluationStatus: z.enum(['PENDING', 'PROCESSING', 'FAILED']),
  message: z.string(),
});
const rankSet = z.object({
  overall: z.number().int().nullable(),
  category: z.number().int().nullable(),
  school: z.number().int().nullable(),
});
const completed = z.object({
  attemptId: z.uuid(),
  evaluationStatus: z.literal('COMPLETED'),
  result: z.enum(['PASS', 'FAIL']),
  qualificationStatus: z.enum(['PENDING_RANKING', 'QUALIFIED', 'NOT_QUALIFIED']),
  score: z.number(),
  maximumMarks: z.number(),
  percentage: z.number(),
  percentile: z.number().nullable(),
  rank: rankSet,
  totals: rankSet,
  nextLevel: z.string().nullable(),
  sections: z.array(
    z.object({
      sectionId: z.string(),
      name: z.string(),
      score: z.number(),
      maximumMarks: z.number(),
      percentage: z.number(),
      correct: z.number().int(),
      incorrect: z.number().int(),
      unanswered: z.number().int(),
    }),
  ),
  evaluationVersion: z.number().int(),
  publishedAt: nullableDate,
});
export const studentResultSchema = z.union([completed, waiting]).meta({ id: 'StudentExamResult' });
