import { z } from 'zod';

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
    dailyLimit: z.number().int(),
    attemptsUsedToday: z.number().int(),
    remainingAttempts: z.number().int(),
    resumed: z.boolean(),
    createdAt: z.string(),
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

export const resultSchema = z
  .object({
    attemptId: z.uuid(),
    testType: z.literal('PRACTICE'),
    categoryId: z.uuid().nullable(),
    totalQuestions: z.number().int(),
    answeredCount: z.number().int(),
    skippedCount: z.number().int(),
    unansweredCount: z.number().int(),
    correctCount: z.number().int(),
    incorrectCount: z.number().int(),
    scorePercentage: z.number(),
    timeTakenSeconds: z.number().int(),
    completedAt: z.string(),
    autoSubmitted: z.boolean(),
  })
  .meta({ id: 'PracticeResult' });
export type ResultDto = z.infer<typeof resultSchema>;

export const reviewSchema = z
  .object({
    attemptId: z.uuid(),
    items: z.array(
      z.object({
        order: z.number().int(),
        questionId: z.uuid(),
        type: z.enum(PRACTICE_QUESTION_TYPES),
        text: z.string(),
        options: z.array(
          z.object({ optionId: z.uuid(), text: z.string(), isCorrect: z.boolean() }),
        ),
        selectedOptionId: z.uuid().nullable(),
        answerText: z.string().nullable(),
        correctAnswer: z.string().nullable(),
        outcome: z.enum(['CORRECT', 'INCORRECT', 'SKIPPED']),
        explanation: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: 'PracticeReview' });
export type ReviewDto = z.infer<typeof reviewSchema>;
