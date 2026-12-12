import { z } from 'zod';

import {
  CHECK_CODES,
  CHECK_KEYS,
  SYSTEM_CHECK_STATUSES,
  SYSTEM_CHECKS,
} from './exam-attempts.rules.js';

export const examParamsSchema = z.object({ examId: z.uuid() });

/** `POST /consent`: only an explicit acceptance is a valid body. */
export const consentBodySchema = z
  .strictObject({
    consentAccepted: z.literal(true, { error: 'consentAccepted must be true' }),
    /** Optional for older clients; when sent it must be the current declaration version. */
    consentVersion: z.string().trim().min(1).max(20).optional(),
  })
  .meta({ id: 'ExamConsentRequest' });
export type ConsentBody = z.infer<typeof consentBodySchema>;

/** `POST /start`: the flag alone never counts; the stored consent record is what is verified. */
export const startBodySchema = z
  .strictObject({
    consentConfirmed: z.literal(true, { error: 'consentConfirmed must be true' }),
    /** The id the consent endpoint returned; when sent it must be this student's for this exam. */
    consentId: z.uuid().optional(),
    /** The `checkSessionId` of a recorded system check; a FAILED run refuses the start. */
    systemCheckId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{8,64}$/, { error: 'systemCheckId is not a valid check session id' })
      .optional(),
  })
  .meta({ id: 'StartExamRequest' });
export type StartBody = z.infer<typeof startBodySchema>;

export const checkResultSchema = z.object({
  passed: z.boolean(),
  /** Machine code of the failure; null when the check passed. */
  code: z.enum(CHECK_CODES).nullable(),
  message: z.string(),
});

const checksShape = Object.fromEntries(CHECK_KEYS.map((key) => [key, checkResultSchema])) as Record<
  (typeof CHECK_KEYS)[number],
  typeof checkResultSchema
>;

export const eligibilitySchema = z
  .object({
    eligible: z.boolean(),
    examId: z.uuid(),
    examName: z.string(),
    level: z.string(),
    levelName: z.string(),
    mode: z.enum(['ONLINE', 'IN_PERSON']),
    consentVersion: z.string(),
    serverTime: z.string(),
    attempt: z.object({
      /** The number the next attempt would get, or the number of the running one. */
      number: z.number().int(),
      /** Completed attempts. */
      used: z.number().int(),
      max: z.number().int(),
      existing: z
        .object({
          attemptId: z.uuid(),
          status: z.literal('IN_PROGRESS'),
          startedAt: z.string(),
          expiresAt: z.string(),
        })
        .nullable(),
    }),
    checks: z.object(checksShape),
  })
  .meta({ id: 'ExamEligibility' });
export type EligibilityDto = z.infer<typeof eligibilitySchema>;

export const consentResultSchema = z
  .object({
    consentRecorded: z.literal(true),
    consentVersion: z.string(),
    /** The id of the stored consent (send it to `start` as `consentId`). */
    consentId: z.uuid(),
    /** The same server instant under both names. */
    recordedAt: z.string(),
    acceptedAt: z.string(),
  })
  .meta({ id: 'ExamConsentRecorded' });
export type ConsentResultDto = z.infer<typeof consentResultSchema>;

export const startResultSchema = z
  .object({
    attemptId: z.uuid(),
    examId: z.uuid(),
    level: z.string(),
    status: z.literal('IN_PROGRESS'),
    startedAt: z.string(),
    expiresAt: z.string(),
    attemptNumber: z.number().int(),
    /** True when the running attempt was returned instead of creating one. */
    resumed: z.boolean(),
  })
  .meta({ id: 'ExamAttemptStarted' });
export type StartResultDto = z.infer<typeof startResultSchema>;

// --- instructions -----------------------------------------------------------------------------

const requirementLevelSchema = z.enum(['REQUIRED', 'OPTIONAL', 'NOT_REQUIRED']);

export const instructionsSchema = z
  .object({
    examId: z.uuid(),
    examName: z.string(),
    level: z.string(),
    levelName: z.string(),
    mode: z.enum(['ONLINE', 'IN_PERSON']),
    durationMinutes: z.number().int(),
    /** Number of template sections; 0 for an exam without a template. */
    sections: z.number().int(),
    /** Sum of the section question counts; null for an exam without a template. */
    totalQuestions: z.number().int().nullable(),
    sectionList: z.array(
      z.object({
        position: z.number().int(),
        name: z.string(),
        questionCount: z.number().int(),
        durationMinutes: z.number().int().nullable(),
      }),
    ),
    markingScheme: z.object({
      totalMarks: z.number(),
      /** The common value, or null when the sections differ. */
      marksPerQuestion: z.number().nullable(),
      negativeMarking: z.boolean(),
      negativeMarksPerWrongAnswer: z.number().nullable(),
    }),
    passing: z.object({ overallPercentage: z.number().nullable() }),
    navigation: z.object({
      mode: z.enum(['FREE', 'LOCKED_SEQUENTIAL']),
      summary: z.string(),
    }),
    submissionRules: z.array(z.string()),
    instructions: z.array(z.string()),
    technicalRequirements: z.object({
      supportedBrowsers: z.array(z.object({ name: z.string(), minVersion: z.number().int() })),
      minimumScreen: z.object({ width: z.number().int(), height: z.number().int() }),
      webcam: requirementLevelSchema,
      microphone: requirementLevelSchema,
      fullscreen: requirementLevelSchema,
      internet: z.object({
        maxLatencyMs: z.number().int(),
        warnLatencyMs: z.number().int(),
        minDownloadMbps: z.number().nullable(),
        speedTest: z.boolean(),
        speedTestBytes: z.number().int(),
      }),
    }),
    /** Whether the browser must be fullscreen (the same as `technicalRequirements.fullscreen`). */
    fullscreenRequired: z.boolean(),
    /** The resume policy that will be captured when the attempt starts. */
    resumePolicy: z.object({
      enabled: z.boolean(),
      maxResumes: z.number().int(),
      allowNewTabResume: z.boolean(),
      allowBrowserRestart: z.boolean(),
    }),
    proctoring: z.object({
      enabled: z.boolean(),
      summary: z.string(),
      /** The violation limit of the captured policy; null when violations are not counted. */
      policy: z.object({ maxViolations: z.number().int().nullable() }),
    }),
    declaration: z.object({ version: z.string(), text: z.string() }),
    /** Exactly what `GET /eligibility` returns, so one call renders the page. */
    eligibility: eligibilitySchema,
  })
  .meta({ id: 'ExamInstructions' });
export type InstructionsDto = z.infer<typeof instructionsSchema>;

// --- system check -----------------------------------------------------------------------------

/** A scalar the browser may attach to a result: no nesting. */
const detailValueSchema = z.union([z.string().max(100), z.number(), z.boolean()]);

const systemCheckResultSchema = z.strictObject({
  check: z.enum(SYSTEM_CHECKS),
  /** CHECKING is refused: only finished results are stored. */
  status: z.enum(SYSTEM_CHECK_STATUSES),
  message: z.string().max(300).optional(),
  details: z
    .record(z.string().min(1).max(50), detailValueSchema)
    .refine((details) => Object.keys(details).length <= 10, {
      error: 'details may have at most 10 entries',
    })
    .refine((details) => JSON.stringify(details).length <= 1024, {
      error: 'details are too large',
    })
    .optional(),
});

export const systemCheckBodySchema = z
  .strictObject({
    checkSessionId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, {
      error: 'checkSessionId must be 8 to 64 letters, digits, - or _',
    }),
    results: z
      .array(systemCheckResultSchema)
      .min(1)
      .max(12)
      .superRefine((results, context) => {
        const seen = new Set<string>();
        for (const [index, result] of results.entries()) {
          if (seen.has(result.check)) {
            context.addIssue({
              code: 'custom',
              path: [index, 'check'],
              message: 'Send at most one result per check.',
            });
          }
          seen.add(result.check);
        }
      }),
  })
  .meta({ id: 'ExamSystemCheckRequest' });
export type SystemCheckBody = z.infer<typeof systemCheckBodySchema>;

export const systemCheckResultResponseSchema = z
  .object({
    recorded: z.literal(true),
    checkSessionId: z.string(),
    overallStatus: z.enum(['PASSED', 'WARNING', 'FAILED']),
    recordedAt: z.string(),
  })
  .meta({ id: 'ExamSystemCheckRecorded' });
export type SystemCheckResultDto = z.infer<typeof systemCheckResultResponseSchema>;

// --- next-level invitation ----------------------------------------------------------------------

export const levelInvitationSchema = z
  .object({
    eligible: z.boolean(),
    /** Why there is no invitation (only when `eligible` is false). */
    reason: z
      .enum([
        'LEVEL_1_NOT_QUALIFIED',
        'LEVEL_1_RESULT_PENDING',
        'NO_LEVEL_1_RESULT',
        'NO_EXAM_SCHEDULED',
        'ELIGIBILITY_EXPIRED',
        'ELIGIBILITY_REVOKED',
      ])
      .optional(),
    message: z.string().optional(),
    status: z.enum(['PENDING', 'ELIGIBLE', 'NOT_ELIGIBLE', 'EXPIRED', 'USED']).optional(),
    level: z.string().optional(),
    levelName: z.string().optional(),
    eligibilityId: z.uuid().optional(),
    qualifiedAt: z.string().nullable().optional(),
    expiresAt: z.string().nullable().optional(),
    exam: z
      .object({
        examId: z.uuid(),
        level: z.string(),
        levelName: z.string(),
        name: z.string(),
        status: z.enum(['SCHEDULED', 'OPEN', 'CLOSED', 'CANCELLED']),
        startAt: z.string().nullable(),
        endAt: z.string().nullable(),
        durationMinutes: z.number().int(),
        mode: z.enum(['ONLINE', 'IN_PERSON']),
        slot: z
          .object({
            slotId: z.uuid(),
            startsAt: z.string(),
            endsAt: z.string(),
            label: z.string().nullable(),
          })
          .nullable(),
        feeAmount: z.string(),
        feeRequired: z.boolean(),
        feePaid: z.boolean(),
        registrationStatus: z.enum(['PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED']).nullable(),
        needsSlot: z.boolean(),
      })
      .optional(),
    eligibility: eligibilitySchema.optional(),
  })
  .meta({ id: 'LevelInvitation' });
export type LevelInvitationDto = z.infer<typeof levelInvitationSchema>;

// --- Level 1 re-attempt eligibility (docs/student-result-api.md) --------------------------------

export const REATTEMPT_REASONS = [
  'NO_LEVEL_1_ATTEMPT',
  'ALREADY_QUALIFIED',
  'RESULT_NOT_PUBLISHED',
  'ATTEMPT_IN_PROGRESS',
  'NO_ATTEMPTS_LEFT',
  'EXAM_CLOSED',
] as const;

export const reattemptEligibilitySchema = z
  .object({
    /** True: another attempt can be started (after paying `fee` when it is required and unpaid). */
    eligible: z.boolean(),
    /** Why not (only when `eligible` is false). */
    reason: z.enum(REATTEMPT_REASONS).nullable(),
    message: z.string(),
    /** The Level 1 exam of the student's latest finished attempt; null without one. */
    exam: z
      .object({
        examId: z.uuid(),
        name: z.string(),
        level: z.string(),
        levelName: z.string(),
        /** There is no exam-cycle record yet: always null until one exists. */
        examCycle: z.string().nullable(),
        startsAt: z.string().nullable(),
        endsAt: z.string().nullable(),
      })
      .nullable(),
    attempts: z
      .object({ used: z.number().int(), max: z.number().int(), remaining: z.number().int() })
      .nullable(),
    /** The re-attempt fee (the exam fee); `paid` once it is paid for the next attempt. */
    fee: z
      .object({
        required: z.boolean(),
        amount: z.number(),
        currency: z.string(),
        paid: z.boolean(),
      })
      .nullable(),
  })
  .meta({ id: 'ReattemptEligibility' });
export type ReattemptEligibilityDto = z.infer<typeof reattemptEligibilitySchema>;
