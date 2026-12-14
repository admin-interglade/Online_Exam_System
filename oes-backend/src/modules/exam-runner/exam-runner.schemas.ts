import { z } from 'zod';

import { PROCTORING_ACTIONS } from '../system-settings/index.js';

import {
  MAX_SYNC_ANSWERS,
  metadataProblem,
  PALETTE_STATUSES,
  PROCTOR_EVENT_TYPES,
  SESSION_ID_PATTERN,
  SUPPORTED_TYPES,
} from './exam-runner.rules.js';
import { MAX_BATCH_EVENTS } from './proctor-ingestion.js';

/** The statuses a student can see: running, or finished by hand, by the clock or by a proctor. */
const ATTEMPT_STATUSES = [
  'IN_PROGRESS',
  'SUBMITTED',
  'AUTO_SUBMITTED',
  'FORCED_SUBMITTED',
] as const;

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

const clientIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,64}$/, 'Use 8 to 64 letters, digits, - and _');

/**
 * Browser and device details the page can read (docs/proctoring-events-api.md). Every field is
 * optional: browsers differ. The user agent and the IP come from the request, never from here.
 */
export const deviceInfoSchema = z
  .strictObject({
    platform: z.string().max(60).optional(),
    language: z.string().max(35).optional(),
    timeZone: z.string().max(60).optional(),
    /** `1920x1080`. */
    screen: z
      .string()
      .regex(/^\d{1,5}x\d{1,5}$/)
      .optional(),
    viewport: z
      .string()
      .regex(/^\d{1,5}x\d{1,5}$/)
      .optional(),
    pixelRatio: z.number().min(0).max(10).optional(),
    cores: z.number().int().min(0).max(1024).optional(),
    memoryGb: z.number().min(0).max(1024).optional(),
    touch: z.boolean().optional(),
    connection: z.string().max(20).optional(),
  })
  .meta({ id: 'ProctorDeviceInfo' });
export type DeviceInfo = z.infer<typeof deviceInfoSchema>;

const eventMetadataSchema = z
  .record(z.string().max(50), z.union([z.string().max(100), z.number(), z.boolean()]))
  .refine((value) => Object.keys(value).length <= 10, 'At most 10 values')
  .refine((value) => JSON.stringify(value).length <= 1024, 'At most 1 KB');

/** Where the student was when it happened: the question and section on screen. */
const eventContextFields = {
  questionId: z.uuid().optional(),
  /** The runner's section id (`section-2`). */
  sectionId: z.string().max(20).optional(),
  /** The browser's id of the webcam snapshot taken for this event (`snapshotId` of its upload). */
  snapshotRef: clientIdSchema.optional(),
};

export const proctorEventBodySchema = z
  .strictObject({
    eventType: z.enum(PROCTOR_EVENT_TYPES),
    /**
     * The browser's id for this event, reused when it retries or replays a buffered event, so the
     * event is stored once per attempt. Optional for older clients.
     */
    eventId: clientIdSchema.optional(),
    occurredAt: z.iso.datetime(),
<<<<<<< Updated upstream
    metadata: z
      .record(z.string().max(50), z.union([z.string().max(100), z.number(), z.boolean()]))
      .refine((value) => Object.keys(value).length <= 10, 'At most 10 values')
      .refine((value) => JSON.stringify(value).length <= 1024, 'At most 1 KB')
      .optional(),
=======
    metadata: eventMetadataSchema.optional(),
    ...eventContextFields,
    device: deviceInfoSchema.optional(),
  })
  .superRefine((body, context) => {
    const problem = metadataProblem(body.eventType, body.metadata);
    if (problem) context.addIssue({ code: 'custom', path: ['metadata'], message: problem });
>>>>>>> Stashed changes
  })
  .meta({ id: 'ExamProctorEventRequest' });
export type ProctorEventBody = z.infer<typeof proctorEventBodySchema>;

/**
 * Up to 50 events in the order they happened, each with its own id (required here: a batch is
 * always retried). Metadata is checked per event: one that does not fit is REJECTED and the
 * others are still stored.
 */
export const proctorEventBatchBodySchema = z
  .strictObject({
    events: z
      .array(
        z.strictObject({
          eventType: z.enum(PROCTOR_EVENT_TYPES),
          eventId: clientIdSchema,
          occurredAt: z.iso.datetime(),
          metadata: eventMetadataSchema.optional(),
          ...eventContextFields,
        }),
      )
      .min(1)
      .max(MAX_BATCH_EVENTS),
    device: deviceInfoSchema.optional(),
  })
  .meta({ id: 'ExamProctorEventBatchRequest' });
export type ProctorEventBatchBody = z.infer<typeof proctorEventBatchBodySchema>;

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

const pausedSchema = z.object({ since: z.string(), reason: z.string().nullable() }).nullable();

/** An action a proctoring rule took, as the student is told (docs/proctoring-rules-api.md). */
const ruleActionSchema = z.object({
  action: z.enum(['WARN', 'FINAL_WARNING', 'FLAG_FOR_REVIEW', 'PAUSE', 'AUTO_SUBMIT']),
  message: z.string(),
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
    proctoring: z.object({
      enabled: z.boolean(),
      /** The policy captured on the attempt and the server's violation count so far. */
      policyEnabled: z.boolean(),
      maxViolations: z.number().int(),
      flagAfter: z.number().int(),
      action: z.enum(PROCTORING_ACTIONS),
      violationCount: z.number().int(),
    }),
    /** Set while a proctoring rule holds the attempt paused (the timer is frozen). */
    paused: pausedSchema,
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
    paused: pausedSchema,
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
    /** True when this `eventId` was already stored: nothing new was written. */
    duplicate: z.boolean(),
    /** Whether this event type counts as a violation. */
    violation: z.boolean(),
    /** The server's violation count of the attempt, this event included. */
    violationCount: z.number().int(),
    maxViolations: z.number().int(),
    flagAfter: z.number().int(),
    /** Whether the captured policy is switched on (off: events are only recorded). */
    policyEnabled: z.boolean(),
    action: z.enum(PROCTORING_ACTIONS),
    severity: z.enum(['INFO', 'WARNING', 'CRITICAL']).nullable(),
    /** What the rules did because of this event (warnings, pause, flag, submission). */
    actions: z.array(ruleActionSchema),
    /** Whether the attempt is paused after this event. */
    paused: z.boolean(),
  })
  .meta({ id: 'ExamProctorEventResult' });
export type ProctorEventResultDto = z.infer<typeof proctorEventResultSchema>;

export const proctorEventBatchResultSchema = z
  .object({
    /** One per event, in the order sent. */
    results: z.array(
      z.object({
        eventId: z.string(),
        /** STORED, DUPLICATE (already stored: nothing new), DROPPED or REJECTED (do not resend). */
        status: z.enum(['STORED', 'DUPLICATE', 'DROPPED', 'REJECTED']),
        reason: z
          .enum(['EVENT_LIMIT', 'REPEATED_NETWORK_STATE', 'AFTER_ATTEMPT_END', 'INVALID_METADATA'])
          .nullable(),
        severity: z.enum(['INFO', 'WARNING', 'CRITICAL']).nullable(),
        violation: z.boolean(),
      }),
    ),
    /** The attempt's status after the batch (FORCED_SUBMITTED when this batch ended it). */
    attemptStatus: z.enum(ATTEMPT_STATUSES),
    /** True when the attempt had already ended: events were stored for review only. */
    late: z.boolean(),
    violationCount: z.number().int(),
    maxViolations: z.number().int(),
    flagAfter: z.number().int(),
    policyEnabled: z.boolean(),
    action: z.enum(PROCTORING_ACTIONS),
    /** What the rules did because of this batch, in order (none for late events). */
    actions: z.array(ruleActionSchema),
    paused: z.boolean(),
  })
  .meta({ id: 'ExamProctorEventBatchResult' });
export type ProctorEventBatchResultDto = z.infer<typeof proctorEventBatchResultSchema>;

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
