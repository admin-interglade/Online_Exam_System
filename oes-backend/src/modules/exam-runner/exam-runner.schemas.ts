import { z } from 'zod';

import {
  MAX_SYNC_ANSWERS,
  PALETTE_STATUSES,
  PROCTOR_EVENT_TYPES,
  SESSION_ID_PATTERN,
  SUPPORTED_TYPES,
} from './exam-runner.rules.js';

/** The statuses a student can see: running, or finished by hand, by the clock or by a proctor. */
const ATTEMPT_STATUSES = ['IN_PROGRESS', 'SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED'] as const;

export const attemptParamsSchema = z.object({ attemptId: z.uuid() });
export const attemptQuestionParamsSchema = z.object({
  attemptId: z.uuid(),
  questionId: z.uuid(),
});

const paletteStatus = z.enum(PALETTE_STATUSES);

// --- bodies ---------------------------------------------------------------------------------

export const navigateBodySchema = z
  .strictObject({ questionId: z.uuid() })
  .meta({ id: 'ExamNavigateRequest' });

const answerInputSchema = z
  .union([
    z.strictObject({ optionId: z.uuid() }),
    z.strictObject({ optionIds: z.array(z.uuid()).min(1).max(1) }),
    z.strictObject({ text: z.string().trim().min(1).max(40) }),
  ])
  .nullable();

/** The browser's per-question edit counter (docs/exam-recovery-api.md, decision 1). */
const clientVersion = z.number().int().min(1).max(1_000_000);

export const answerBodySchema = z
  .strictObject({
    answer: answerInputSchema,
    /** Optional for older clients: without it the last write wins. */
    clientAnswerVersion: clientVersion.optional(),
    /** Informational only; the server's clock decides everything. */
    clientTimestamp: z.iso.datetime().optional(),
  })
  .meta({ id: 'ExamSaveAnswerRequest' });
export type AnswerBody = z.infer<typeof answerBodySchema>;

export const syncBodySchema = z
  .strictObject({
    answers: z
      .array(
        z.strictObject({
          questionId: z.uuid(),
          answer: answerInputSchema,
          clientVersion,
          clientTimestamp: z.iso.datetime().optional(),
        }),
      )
      .min(1)
      .max(MAX_SYNC_ANSWERS),
  })
  .meta({ id: 'ExamSyncAnswersRequest' });
export type SyncBody = z.infer<typeof syncBodySchema>;

export const sessionIdSchema = z
  .string()
  .regex(SESSION_ID_PATTERN, 'Use 8 to 64 letters, digits, hyphens or underscores');

export const resumeBodySchema = z
  .strictObject({
    sessionId: sessionIdSchema,
    reason: z
      .string()
      .regex(/^[A-Z_]{1,40}$/)
      .optional(),
  })
  .meta({ id: 'ExamResumeRequest' });
export type ResumeBody = z.infer<typeof resumeBodySchema>;

export const reviewBodySchema = z
  .strictObject({ markedForReview: z.boolean() })
  .meta({ id: 'ExamReviewRequest' });

export const proctorEventBodySchema = z
  .strictObject({
    eventType: z.enum(PROCTOR_EVENT_TYPES),
    occurredAt: z.iso.datetime(),
    metadata: z
      .record(
        z.string().max(50),
        z.union([z.string().max(100), z.number(), z.boolean()]),
      )
      .refine((value) => Object.keys(value).length <= 10, 'At most 10 values')
      .refine((value) => JSON.stringify(value).length <= 1024, 'At most 1 KB')
      .optional(),
  })
  .meta({ id: 'ExamProctorEventRequest' });
export type ProctorEventBody = z.infer<typeof proctorEventBodySchema>;

/** 8 to 100 characters, chosen by the client once per submit action (retries reuse it). */
export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_:.-]{8,100}$/, 'Use 8 to 100 letters, digits, and - _ : .');

export const submitBodySchema = z
  .strictObject({
    submissionType: z.enum(['MANUAL', 'AUTO']),
    idempotencyKey: idempotencyKeySchema.optional(),
  })
  .meta({ id: 'ExamSubmitRequest' });
export type SubmitBody = z.infer<typeof submitBodySchema>;

// --- responses ------------------------------------------------------------------------------

const totalsSchema = z.object({
  questions: z.number().int(),
  answered: z.number().int(),
  markedForReview: z.number().int(),
  notVisited: z.number().int(),
});

export const attemptQuestionsSchema = z
  .object({
    attemptId: z.uuid(),
    examId: z.uuid(),
    examName: z.string(),
    level: z.string(),
    studentName: z.string(),
    status: z.enum(ATTEMPT_STATUSES),
    startedAt: z.string(),
    expiresAt: z.string(),
    serverTime: z.string(),
    remainingTimeSeconds: z.number().int(),
    timerMode: z.literal('OVERALL'),
    navigationMode: z.enum(['FREE', 'SEQUENTIAL']),
    currentSectionId: z.string().nullable(),
    fullscreenRequired: z.boolean(),
    warningThresholdsSeconds: z.array(z.number().int()),
    proctoring: z.object({ enabled: z.boolean() }),
    resumeCount: z.number().int(),
    maxResumes: z.number().int(),
    sessionId: z.string().nullable(),
    /** Set once the attempt is finished (any way); null while it runs. */
    submission: z
      .object({
        submissionId: z.uuid(),
        receiptNumber: z.string(),
        submissionType: z.enum(['MANUAL', 'TIMEOUT', 'PROCTOR_FORCED']),
        submittedAt: z.string(),
        answered: z.number().int(),
        unanswered: z.number().int(),
        markedForReview: z.number().int(),
      })
      .nullable(),
    totals: totalsSchema,
    sections: z.array(
      z.object({
        sectionId: z.string(),
        name: z.string(),
        order: z.number().int(),
        questionCount: z.number().int(),
        answeredCount: z.number().int(),
        markedForReviewCount: z.number().int(),
        accessible: z.boolean(),
      }),
    ),
    questions: z.array(
      z.object({
        questionId: z.uuid(),
        sectionId: z.string(),
        questionNumber: z.number().int(),
        questionText: z.string().nullable(),
        questionType: z.enum(SUPPORTED_TYPES),
        options: z.array(z.object({ optionId: z.uuid(), label: z.string(), text: z.string() })),
        answer: z
          .union([z.object({ optionId: z.uuid() }), z.object({ text: z.string() })])
          .nullable(),
        serverVersion: z.number().int(),
        clientVersion: z.number().int(),
        status: paletteStatus,
        markedForReview: z.boolean(),
        accessible: z.boolean(),
      }),
    ),
  })
  .meta({ id: 'ExamAttemptQuestions' });
export type AttemptQuestionsDto = z.infer<typeof attemptQuestionsSchema>;

export const attemptStatusSchema = z
  .object({
    attemptId: z.uuid(),
    status: z.enum(ATTEMPT_STATUSES),
    serverTime: z.string(),
    remainingTimeSeconds: z.number().int(),
    expiresAt: z.string(),
    submittedAt: z.string().nullable(),
    autoSubmitted: z.boolean(),
    resumeCount: z.number().int(),
    maxResumes: z.number().int(),
    totals: totalsSchema,
  })
  .meta({ id: 'ExamAttemptStatus' });
export type AttemptStatusDto = z.infer<typeof attemptStatusSchema>;

export const navigateResultSchema = z
  .object({
    questionId: z.uuid(),
    status: paletteStatus,
    currentSectionId: z.string(),
    sectionChanged: z.boolean(),
    serverTime: z.string(),
    remainingTimeSeconds: z.number().int(),
  })
  .meta({ id: 'ExamNavigateResult' });
export type NavigateResultDto = z.infer<typeof navigateResultSchema>;

const savedAnswerSchema = z
  .union([z.object({ optionId: z.uuid() }), z.object({ text: z.string() })])
  .nullable();

export const answerResultSchema = z
  .object({
    attemptId: z.uuid(),
    questionId: z.uuid(),
    answer: savedAnswerSchema,
    serverVersion: z.number().int(),
    clientVersion: z.number().int(),
    status: paletteStatus,
    markedForReview: z.boolean(),
    savedAt: z.string(),
    remainingTimeSeconds: z.number().int(),
  })
  .meta({ id: 'ExamAnswerResult' });
export type AnswerResultDto = z.infer<typeof answerResultSchema>;

export const reviewResultSchema = z
  .object({
    questionId: z.uuid(),
    markedForReview: z.boolean(),
    status: paletteStatus,
  })
  .meta({ id: 'ExamReviewResult' });
export type ReviewResultDto = z.infer<typeof reviewResultSchema>;

export const proctorEventResultSchema = z
  .object({
    recorded: z.boolean(),
    /** Only when the event ended the exam (a FORCE_SUBMIT policy): FORCED_SUBMITTED. */
    attemptStatus: z.literal('FORCED_SUBMITTED').optional(),
  })
  .meta({ id: 'ExamProctorEventResult' });

export const submitResultSchema = z
  .object({
    attemptId: z.uuid(),
    submissionId: z.uuid(),
    status: z.enum(['SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED']),
    submissionType: z.enum(['MANUAL', 'TIMEOUT', 'PROCTOR_FORCED']),
    submittedAt: z.string(),
    receiptNumber: z.string(),
    autoSubmitted: z.boolean(),
    answeredCount: z.number().int(),
    unansweredCount: z.number().int(),
    markedForReviewCount: z.number().int(),
  })
  .meta({ id: 'ExamSubmitResult' });
export type SubmitResultDto = z.infer<typeof submitResultSchema>;

export const syncResultSchema = z
  .object({
    synced: z.array(
      z.object({
        questionId: z.uuid(),
        serverVersion: z.number().int(),
        clientVersion: z.number().int(),
        status: z.enum(['SYNCED', 'DUPLICATE']),
        answerStatus: paletteStatus,
        savedAt: z.string(),
      }),
    ),
    failed: z.array(
      z.object({
        questionId: z.uuid(),
        code: z.enum([
          'STALE_ANSWER_VERSION',
          'INVALID_ANSWER',
          'QUESTION_NOT_FOUND',
          'SECTION_ACCESS_DENIED',
        ]),
        message: z.string(),
        serverVersion: z.number().int().optional(),
        clientVersion: z.number().int().optional(),
        answer: savedAnswerSchema.optional(),
      }),
    ),
    remainingTimeSeconds: z.number().int(),
    serverTime: z.string(),
  })
  .meta({ id: 'ExamSyncAnswersResult' });
export type SyncResultDto = z.infer<typeof syncResultSchema>;

export const resumeResultSchema = z
  .object({
    attemptId: z.uuid(),
    status: z.literal('IN_PROGRESS'),
    resumeAllowed: z.literal(true),
    sessionId: z.string(),
    sessionStatus: z.enum(['STARTED', 'CONTINUED', 'RESUMED']),
    resumeCount: z.number().int(),
    maxResumes: z.number().int(),
    resumesRemaining: z.number().int(),
    serverTime: z.string(),
    expiresAt: z.string(),
    remainingTimeSeconds: z.number().int(),
    lastSavedAt: z.string().nullable(),
    policy: z.object({
      allowNewTabResume: z.boolean(),
      allowBrowserRestart: z.boolean(),
      timerContinuesWhileOffline: z.literal(true),
    }),
  })
  .meta({ id: 'ExamResumeResult' });
export type ResumeResultDto = z.infer<typeof resumeResultSchema>;

// --- submission summary, receipt, forced submission (docs/exam-submission-api.md) -------------

export const submissionSummarySchema = z
  .object({
    attemptId: z.uuid(),
    status: z.enum(ATTEMPT_STATUSES),
    totalQuestions: z.number().int(),
    answered: z.number().int(),
    unanswered: z.number().int(),
    markedForReview: z.number().int(),
    answeredAndMarked: z.number().int(),
    remainingTimeSeconds: z.number().int(),
    serverTime: z.string(),
    canSubmit: z.boolean(),
  })
  .meta({ id: 'ExamSubmissionSummary' });
export type SubmissionSummaryDto = z.infer<typeof submissionSummarySchema>;

export const submissionReceiptSchema = z
  .object({
    receiptNumber: z.string(),
    submissionId: z.uuid(),
    attemptId: z.uuid(),
    submissionType: z.enum(['MANUAL', 'TIMEOUT', 'PROCTOR_FORCED']),
    submittedAt: z.string(),
    status: z.enum(['SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED']),
    studentName: z.string(),
    examName: z.string(),
    level: z.string(),
    levelName: z.string(),
    examCycle: z.string().nullable(),
    totalQuestions: z.number().int(),
    answered: z.number().int(),
    unanswered: z.number().int(),
    markedForReview: z.number().int(),
    resultStatus: z.enum(['PENDING_REVIEW', 'PUBLISHED', 'WITHHELD']),
    documentUrl: z.string().nullable(),
    generatedAt: z.string(),
  })
  .meta({ id: 'ExamSubmissionReceipt' });
export type SubmissionReceiptDto = z.infer<typeof submissionReceiptSchema>;

export const FORCE_REASON_CODES = [
  'PROCTORING_VIOLATION_THRESHOLD',
  'MANUAL_PROCTOR_ACTION',
  'IDENTITY_MISMATCH',
  'OTHER',
] as const;

export const forceSubmitBodySchema = z
  .strictObject({
    reasonCode: z.enum(FORCE_REASON_CODES),
    reason: z.string().trim().min(5).max(500),
    /** Informational: the server recounts the violations from the stored events. */
    violationCount: z.number().int().min(0).max(10_000).optional(),
    idempotencyKey: idempotencyKeySchema,
  })
  .meta({ id: 'ExamForceSubmitRequest' });
export type ForceSubmitBody = z.infer<typeof forceSubmitBodySchema>;

export const forceSubmitResultSchema = z
  .object({
    attemptId: z.uuid(),
    submissionId: z.uuid(),
    status: z.enum(['SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED']),
    submissionType: z.enum(['MANUAL', 'TIMEOUT', 'PROCTOR_FORCED']),
    submittedAt: z.string(),
    /** True when the attempt was already finished: nothing was changed. */
    alreadySubmitted: z.boolean(),
  })
  .meta({ id: 'ExamForceSubmitResult' });
export type ForceSubmitResultDto = z.infer<typeof forceSubmitResultSchema>;
