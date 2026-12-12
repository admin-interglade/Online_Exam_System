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

const rankTotals = z.object({
  overall: z.number().int().nullable(),
  category: z.number().int().nullable(),
  school: z.number().int().nullable(),
});
const qualificationStatus = z.enum(['QUALIFIED', 'NOT_QUALIFIED', 'PENDING', 'NOT_ELIGIBLE']);
const sectionView = z.object({
  sectionId: z.string(),
  name: z.string(),
  maxMarks: z.number(),
  marksObtained: z.number(),
  percentage: z.number(),
  correctCount: z.number().int(),
  incorrectCount: z.number().int(),
  unansweredCount: z.number().int(),
  averageScore: z.number().nullable(),
  topperScore: z.number().nullable(),
  differenceFromAverage: z.number().nullable(),
  differenceFromTopper: z.number().nullable(),
});
export const studentResultSchema = z
  .object({
    attemptId: z.uuid(),
    exam: z.object({
      examId: z.uuid(),
      name: z.string(),
      level: z.string(),
      levelName: z.string(),
      examCycle: z.string().nullable(),
    }),
    student: z.object({ name: z.string(), rollNumber: z.string().nullable() }),
    result: z.object({
      totalMarks: z.number(),
      marksObtained: z.number(),
      percentage: z.number(),
      percentile: z.number().nullable(),
      overallRank: z.number().int().nullable(),
      categoryRank: z.number().int().nullable(),
      schoolRank: z.number().int().nullable(),
      totals: rankTotals,
      outcome: z.enum(['PASS', 'FAIL']),
      status: qualificationStatus,
      publishedAt: nullableDate,
      evaluationVersion: z.number().int(),
    }),
    sections: z.array(sectionView),
    qualification: z.object({
      status: qualificationStatus,
      nextLevel: z.string().nullable(),
      nextLevelName: z.string().nullable(),
      nextExamAvailable: z.boolean().nullable(),
      message: z.string(),
      nextSteps: z.array(z.string()),
      actions: z.object({
        viewNextLevel: z.boolean(),
        improvementPlan: z.boolean(),
        registerReattempt: z.boolean(),
      }),
    }),
    download: z.object({ available: z.boolean() }),
  })
  .meta({ id: 'StudentExamResult' });

export const studentResultSectionsSchema = z
  .object({ attemptId: z.uuid(), sections: z.array(sectionView) })
  .meta({ id: 'StudentExamResultSections' });
