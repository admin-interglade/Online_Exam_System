import { z } from 'zod';

import { pageMetaSchema } from '../../common/http/pagination.js';
import { idParamsSchema } from '../../common/validation/schemas.js';

import { PRACTICE_QUESTION_TYPES } from './practice-tests.rules.js';

export const practiceQuerySchema = z.object({
  categoryId: z.uuid().optional(),
  testType: z.literal('PRACTICE').default('PRACTICE'),
});
export type PracticeQuery = z.infer<typeof practiceQuerySchema>;

export const START_BLOCKED_REASONS = [
  'SIGN_IN_REQUIRED',
  'STUDENT_ACCOUNT_REQUIRED',
  'NO_CATEGORY',
  // The student's account is not active yet (e.g. the registration fee is unpaid).
  'ACCOUNT_NOT_ACTIVE',
  'DAILY_LIMIT_REACHED',
  'NOT_ENOUGH_QUESTIONS',
] as const;

export const practiceInfoSchema = z
  .object({
    testType: z.literal('PRACTICE'),
    categoryId: z.uuid().nullable(),
    categoryName: z.string().nullable(),
    audience: z.enum(['STUDENT', 'VISITOR']),
    totalQuestions: z.number().int(),
    durationSeconds: z.number().int(),
    timePerQuestionSeconds: z.number().int(),
    proctoringEnabled: z.boolean(),
    canStart: z.boolean(),
    startBlockedReason: z.enum(START_BLOCKED_REASONS).nullable(),
    defaultDailyLimit: z.number().int().nullable(),
    dailyLimit: z.number().int().nullable(),
    attemptsUsedToday: z.number().int().nullable(),
    remainingAttempts: z.number().int().nullable(),
    limitReached: z.boolean().nullable(),
    resetAt: z.string().nullable(),
    timeZone: z.string(),
    activeAttemptId: z.uuid().nullable(),
  })
  .meta({ id: 'PracticeInfo' });
export type PracticeInfoDto = z.infer<typeof practiceInfoSchema>;

/** `sectionId` is accepted for the existing contract, but sections are not supported (null). */
export const createAttemptBodySchema = z
  .strictObject({
    testType: z.literal('PRACTICE'),
    categoryId: z.uuid().nullish(),
    sectionId: z.null().optional(),
  })
  .meta({ id: 'CreatePracticeAttempt' });
export type CreateAttemptBody = z.infer<typeof createAttemptBodySchema>;

export const attemptParamsSchema = idParamsSchema;

export const answerBodySchema = z
  .strictObject({
    questionId: z.uuid(),
    action: z.enum(['ANSWER', 'SKIP']),
    selectedOptionId: z.uuid().nullish(),
    answerText: z.string().trim().min(1).max(50).nullish(),
  })
  .meta({ id: 'PracticeAnswer' });
export type AnswerBody = z.infer<typeof answerBodySchema>;

export const runnerQuestionSchema = z
  .object({
    questionId: z.uuid(),
    order: z.number().int(),
    type: z.enum(PRACTICE_QUESTION_TYPES),
    text: z.string(),
    /** Empty for NUMERIC questions, which the student answers by typing. Never carries a key. */
    options: z.array(z.object({ optionId: z.uuid(), text: z.string() })),
  })
  .meta({ id: 'PracticeQuestion' });
export type RunnerQuestionDto = z.infer<typeof runnerQuestionSchema>;

const ATTEMPT_STATUSES = ['CREATED', 'IN_PROGRESS', 'COMPLETED', 'EXPIRED'] as const;

export const createdAttemptSchema = z
  .object({
    attemptId: z.uuid(),
    testType: z.literal('PRACTICE'),
    categoryId: z.uuid().nullable(),
    status: z.enum(ATTEMPT_STATUSES),
    totalQuestions: z.number().int(),
    durationSeconds: z.number().int(),
    timePerQuestionSeconds: z.number().int(),
    proctoringEnabled: z.boolean(),
    // Null for a visitor when no visitor limit is configured (the default).
    dailyLimit: z.number().int().nullable(),
    attemptsUsedToday: z.number().int().nullable(),
    remainingAttempts: z.number().int().nullable(),
    resumed: z.boolean(),
    createdAt: z.string(),
    /**
     * A visitor's secret for this attempt, shown once. Send it as `X-Practice-Token` on every
     * later call for the attempt. Always null for a signed-in student.
     */
    accessToken: z.string().nullable(),
    questions: z.array(runnerQuestionSchema),
  })
  .meta({ id: 'PracticeAttemptCreated' });
export type CreatedAttemptDto = z.infer<typeof createdAttemptSchema>;

export const attemptSchema = z
  .object({
    attemptId: z.uuid(),
    testType: z.literal('PRACTICE'),
    categoryId: z.uuid().nullable(),
    status: z.enum(ATTEMPT_STATUSES),
    totalQuestions: z.number().int(),
    durationSeconds: z.number().int(),
    timePerQuestionSeconds: z.number().int(),
    currentQuestionIndex: z.number().int(),
    remainingSeconds: z.number().int(),
    /** Seconds left on the current question (server clock); null when questions are untimed. */
    questionRemainingSeconds: z.number().int().nullable(),
    beganAt: z.string().nullable(),
    answers: z.array(
      z.object({
        questionId: z.uuid(),
        action: z.enum(['ANSWER', 'SKIP']),
        selectedOptionId: z.uuid().nullable(),
        answerText: z.string().nullable(),
      }),
    ),
    /** Only while the attempt is CREATED or IN_PROGRESS. */
    questions: z.array(runnerQuestionSchema),
  })
  .meta({ id: 'PracticeAttempt' });
export type AttemptDto = z.infer<typeof attemptSchema>;

export const beginResultSchema = z
  .object({
    attemptId: z.uuid(),
    status: z.enum(ATTEMPT_STATUSES),
    currentQuestionIndex: z.number().int(),
    remainingSeconds: z.number().int(),
    beganAt: z.string().nullable(),
  })
  .meta({ id: 'PracticeAttemptBegun' });

export const answerResultSchema = z
  .object({
    nextQuestionIndex: z.number().int(),
    remainingSeconds: z.number().int(),
    /** True once the last question is answered: the attempt is finalized. */
    finished: z.boolean(),
  })
  .meta({ id: 'PracticeAnswerResult' });

export const submitResultSchema = z
  .object({
    attemptId: z.uuid(),
    status: z.literal('COMPLETED'),
    resultAvailable: z.literal(true),
  })
  .meta({ id: 'PracticeSubmitResult' });

const sectionPerformanceSchema = z.object({
  sectionId: z.string(),
  sectionName: z.string(),
  totalQuestions: z.number().int(),
  correctCount: z.number().int(),
  incorrectCount: z.number().int(),
  unansweredCount: z.number().int(),
  totalMarks: z.number(),
  score: z.number(),
  percentage: z.number(),
});

export const resultSchema = z
  .object({
    attemptId: z.uuid(),
    testType: z.literal('PRACTICE'),
    categoryId: z.uuid().nullable(),
    categoryName: z.string().nullable(),
    status: z.literal('COMPLETED'),
    totalQuestions: z.number().int(),
    /** Questions answered (the "attempted" count). */
    answeredCount: z.number().int(),
    /** Explicit skips: a subset of `unansweredCount`. */
    skippedCount: z.number().int(),
    /** Every question not answered: skipped or never reached. */
    unansweredCount: z.number().int(),
    correctCount: z.number().int(),
    /** Answered but wrong. */
    incorrectCount: z.number().int(),
    score: z.number(),
    totalMarks: z.number(),
    scorePercentage: z.number(),
    timeTakenSeconds: z.number().int(),
    durationSeconds: z.number().int(),
    submittedAt: z.string(),
    completedAt: z.string(),
    autoSubmitted: z.boolean(),
    /** Practice has no sections today: always empty. */
    sectionPerformance: z.array(sectionPerformanceSchema),
  })
  .meta({ id: 'PracticeResult' });
export type ResultDto = z.infer<typeof resultSchema>;

export const studyMaterialSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string().nullable(),
  materialType: z.string(),
  /** An https link. */
  url: z.string(),
});
export type StudyMaterialDto = z.infer<typeof studyMaterialSchema>;

export const reviewSchema = z
  .object({
    attemptId: z.uuid(),
    status: z.literal('COMPLETED'),
    categoryName: z.string().nullable(),
    submittedAt: z.string(),
    totalQuestions: z.number().int(),
    score: z.number(),
    totalMarks: z.number(),
    scorePercentage: z.number(),
    /** Materials related to the attempt's category; possibly empty. */
    studyMaterials: z.array(studyMaterialSchema),
    items: z.array(
      z.object({
        order: z.number().int(),
        questionNumber: z.number().int(),
        questionId: z.uuid(),
        type: z.enum(PRACTICE_QUESTION_TYPES),
        text: z.string(),
        options: z.array(
          z.object({ optionId: z.uuid(), text: z.string(), isCorrect: z.boolean() }),
        ),
        selectedOptionId: z.uuid().nullable(),
        selectedAnswer: z.string().nullable(),
        answerText: z.string().nullable(),
        correctOptionId: z.uuid().nullable(),
        correctAnswer: z.string().nullable(),
        outcome: z.enum(['CORRECT', 'INCORRECT', 'SKIPPED']),
        isAnswered: z.boolean(),
        isCorrect: z.boolean().nullable(),
        marksAwarded: z.number(),
        maxMarks: z.number(),
        explanation: z.string().nullable(),
        /** There is no question-to-material mapping: always empty. */
        studyMaterials: z.array(studyMaterialSchema),
      }),
    ),
  })
  .meta({ id: 'PracticeReview' });
export type ReviewDto = z.infer<typeof reviewSchema>;

/** Filters shared by the history and its analytics. */
const historyFilters = {
  categoryId: z.uuid().optional(),
  fromDate: z.iso.date().optional(),
  toDate: z.iso.date().optional(),
};
const dateOrder = (query: { fromDate?: string | undefined; toDate?: string | undefined }) =>
  !query.fromDate || !query.toDate || query.fromDate <= query.toDate;
const dateOrderIssue = { error: 'fromDate cannot be after toDate.', path: ['fromDate'] };

/** `GET /student/results`: the signed-in student's completed practice attempts. */
export const RESULT_SORT_FIELDS = ['submittedAt', 'score', 'percentage'] as const;
export const studentResultsQuerySchema = z
  .object({
    testType: z.enum(['PRACTICE']).default('PRACTICE'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(10),
    sortBy: z.enum(RESULT_SORT_FIELDS).default('submittedAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
    ...historyFilters,
  })
  .refine(dateOrder, dateOrderIssue);
export type StudentResultsQuery = z.infer<typeof studentResultsQuerySchema>;

/** `GET /student/results/analytics`. */
export const studentAnalyticsQuerySchema = z
  .object(historyFilters)
  .refine(dateOrder, dateOrderIssue);
export type StudentAnalyticsQuery = z.infer<typeof studentAnalyticsQuerySchema>;

export const resultSummarySchema = z.object({
  totalAttempts: z.number().int(),
  averagePercentage: z.number().nullable(),
  bestPercentage: z.number().nullable(),
  latestPercentage: z.number().nullable(),
  averageTimeTakenSeconds: z.number().int().nullable(),
});
export type ResultSummaryDto = z.infer<typeof resultSummarySchema>;

export const resultHistoryItemSchema = z
  .object({
    attemptId: z.uuid(),
    testType: z.literal('PRACTICE'),
    categoryId: z.uuid().nullable(),
    categoryName: z.string().nullable(),
    status: z.literal('COMPLETED'),
    submittedAt: z.string(),
    totalQuestions: z.number().int(),
    correctCount: z.number().int(),
    incorrectCount: z.number().int(),
    unansweredCount: z.number().int(),
    score: z.number(),
    totalMarks: z.number(),
    percentage: z.number(),
    timeTakenSeconds: z.number().int(),
    autoSubmitted: z.boolean(),
  })
  .meta({ id: 'PracticeResultHistoryItem' });
export type ResultHistoryItemDto = z.infer<typeof resultHistoryItemSchema>;

export const resultHistoryResponseSchema = z.object({
  data: z.array(resultHistoryItemSchema),
  meta: z.object({ pagination: pageMetaSchema, summary: resultSummarySchema }),
});

export const analyticsSchema = z
  .object({
    trend: z.array(
      z.object({
        attemptId: z.uuid(),
        submittedAt: z.string(),
        percentage: z.number(),
        score: z.number(),
        totalMarks: z.number(),
      }),
    ),
    trendLimit: z.number().int(),
    sectionsAvailable: z.boolean(),
    sections: z.array(sectionPerformanceSchema),
    topicsAvailable: z.boolean(),
    topics: z.array(
      z.object({
        topic: z.string(),
        totalQuestions: z.number().int(),
        correctCount: z.number().int(),
        incorrectCount: z.number().int(),
        unansweredCount: z.number().int(),
        accuracyPercentage: z.number(),
        attempts: z.number().int(),
        level: z.enum(['STRONG', 'AVERAGE', 'WEAK', 'INSUFFICIENT_DATA']),
      }),
    ),
    thresholds: z.object({
      minQuestionsPerTopic: z.number().int(),
      strongAccuracy: z.number(),
      weakAccuracy: z.number(),
    }),
    studyMaterials: z.array(studyMaterialSchema),
  })
  .meta({ id: 'PracticeAnalytics' });
export type AnalyticsDto = z.infer<typeof analyticsSchema>;
