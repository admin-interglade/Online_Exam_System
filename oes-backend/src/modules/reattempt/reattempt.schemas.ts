import { z } from 'zod';

import { text } from '../../common/validation/schemas.js';

import { REASON_CODES } from './reattempt.rules.js';
import {
  ELIGIBILITY_CYCLE_MODES,
  QUESTION_REUSE_POLICIES,
  REUSE_FALLBACKS,
} from './reattempt.tables.js';

/**
 * Request and response schemas of the Level 1 re-attempt API (docs/reattempt-api.md). Instants
 * are UTC `Z` strings, dates `YYYY-MM-DD` in the organization time zone, amounts main-unit
 * numbers like the rest of the payments API.
 */

const instant = z.string();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const currency = z.string().regex(/^[A-Z]{3}$/);

export const noQuerySchema = z.strictObject({});

// --- admin rules ---------------------------------------------------------------------------------

export const ruleQuerySchema = z.strictObject({
  examId: z.uuid().optional(),
  history: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});
export type RuleQuery = z.output<typeof ruleQuerySchema>;

export const ruleBodySchema = z.strictObject({
  examId: z.uuid().nullish(),
  maxAttempts: z.number(),
  coolingPeriodDays: z.number(),
  minimumGapDays: z.number().default(0),
  eligibilityCycleMode: z.enum(ELIGIBILITY_CYCLE_MODES),
  reattemptFee: z.number(),
  freeReattempt: z.boolean(),
  questionReusePolicy: z.enum(QUESTION_REUSE_POLICIES),
  reuseFallback: z.enum(REUSE_FALLBACKS),
  limitedReuseCount: z.number().default(0),
  autoEligibleAfterFail: z.boolean().default(true),
});
export type RuleBody = z.output<typeof ruleBodySchema>;

export const ruleSchema = z
  .object({
    /** Null while the built-in defaults apply (source DEFAULT, version 0). */
    ruleId: z.uuid().nullable(),
    version: z.number().int(),
    source: z.enum(['DEFAULT', 'EXAM', 'LEVEL']),
    examId: z.uuid().nullable(),
    maxAttempts: z.number().int(),
    coolingPeriodDays: z.number().int(),
    minimumGapDays: z.number().int(),
    eligibilityCycleMode: z.enum(ELIGIBILITY_CYCLE_MODES),
    reattemptFee: z.number(),
    freeReattempt: z.boolean(),
    questionReusePolicy: z.enum(QUESTION_REUSE_POLICIES),
    reuseFallback: z.enum(REUSE_FALLBACKS),
    limitedReuseCount: z.number().int(),
    autoEligibleAfterFail: z.boolean(),
    effectiveFrom: instant.nullable(),
    updatedAt: instant.nullable(),
    updatedBy: z.uuid().nullable(),
  })
  .meta({ id: 'ReattemptRule' });
export type RuleDto = z.output<typeof ruleSchema>;

/** `GET`: the active rule; `history` (every version, newest first) only with `?history=true`. */
export const ruleWithHistorySchema = ruleSchema.extend({
  history: z.array(ruleSchema).optional(),
});
export type RuleWithHistoryDto = z.output<typeof ruleWithHistorySchema>;

/** `PUT`: the active rule after the call; `changed` is false when nothing differed. */
export const ruleSavedSchema = ruleSchema.extend({ changed: z.boolean() });
export type RuleSavedDto = z.output<typeof ruleSavedSchema>;

// --- admin grants --------------------------------------------------------------------------------

export const grantBodySchema = z.strictObject({
  studentId: z.uuid(),
  reason: text(500),
});
export type GrantBody = z.output<typeof grantBodySchema>;

export const grantSchema = z
  .object({
    grantId: z.uuid(),
    studentId: z.uuid(),
    reason: z.string().nullable(),
    grantedAt: instant,
    revokedAt: instant.nullable(),
  })
  .meta({ id: 'ReattemptGrant' });
export type GrantDto = z.output<typeof grantSchema>;

// --- student: eligibility and cycles ------------------------------------------------------------

const feeSchema = z.object({
  amount: z.number(),
  currency,
  required: z.boolean(),
  free: z.boolean(),
});

export const registrationStatusWord = z.enum([
  'PENDING_PAYMENT',
  'REGISTERED',
  'CANCELLED',
  'PAYMENT_FAILED',
  'EXAM_COMPLETED',
]);

export const eligibilitySchema = z
  .object({
    eligible: z.boolean(),
    reasonCode: z.enum(REASON_CODES).nullable(),
    message: z.string().nullable(),
    previousAttempts: z.number().int(),
    maxAttempts: z.number().int(),
    remainingAttempts: z.number().int(),
    coolingPeriod: z.object({
      requiredDays: z.number().int(),
      completedDays: z.number().int(),
      eligibleFrom: day.nullable(),
    }),
    lastAttempt: z
      .object({
        attemptNumber: z.number().int(),
        examName: z.string(),
        attemptDate: day,
        scorePercentage: z.number().nullable(),
        result: z.enum(['QUALIFIED', 'NOT_QUALIFIED', 'DISQUALIFIED', 'PENDING']),
      })
      .nullable(),
    nextEligibleExam: z
      .object({
        examId: z.uuid(),
        name: z.string(),
        examDate: day,
        registrationOpensAt: instant.nullable(),
        registrationDeadline: instant.nullable(),
      })
      .nullable(),
    fee: feeSchema,
    activeRegistration: z
      .object({ registrationId: z.uuid(), status: registrationStatusWord })
      .nullable(),
    ruleVersion: z.number().int(),
  })
  .meta({ id: 'ReattemptEligibility' });
export type EligibilityDto = z.output<typeof eligibilitySchema>;

export const cycleSchema = z
  .object({
    examId: z.uuid(),
    name: z.string(),
    examDate: day,
    startsAt: instant,
    registrationOpensAt: instant.nullable(),
    registrationDeadline: instant.nullable(),
    registrationOpen: z.boolean(),
    fee: feeSchema,
    eligible: z.literal(true),
  })
  .meta({ id: 'ReattemptCycle' });
export type CycleDto = z.output<typeof cycleSchema>;

// --- student: registration and payment -----------------------------------------------------------

export const examBodySchema = z.strictObject({ examId: z.uuid() });

/** What the existing checkout needs (the payments module's `PaymentOrder`). */
export const paymentSchema = z.object({
  paymentId: z.uuid(),
  orderId: z.string(),
  gatewayOrderId: z.string(),
  amount: z.number(),
  currency,
  gatewayKey: z.string(),
  checkoutRequired: z.boolean(),
});

export const registerResultSchema = z
  .object({
    registrationId: z.uuid(),
    attemptNumber: z.number().int(),
    examId: z.uuid(),
    examName: z.string(),
    paymentRequired: z.boolean(),
    status: registrationStatusWord,
    payment: paymentSchema.nullable(),
  })
  .meta({ id: 'ReattemptRegistration' });
export type RegisterResultDto = z.output<typeof registerResultSchema>;

export const createOrderResultSchema = paymentSchema
  .extend({ registrationId: z.uuid() })
  .meta({ id: 'ReattemptOrder' });
export type CreateOrderResultDto = z.output<typeof createOrderResultSchema>;

export const registrationParamsSchema = z.object({ registrationId: z.uuid() });

export const registrationDetailSchema = z
  .object({
    registrationId: z.uuid(),
    examId: z.uuid(),
    examName: z.string(),
    attemptNumber: z.number().int(),
    registrationType: z.enum(['INITIAL', 'REATTEMPT']),
    status: registrationStatusWord,
    paymentStatus: z.enum(['NOT_REQUIRED', 'PENDING', 'PAID', 'FAILED']),
    examAccess: z.boolean(),
    amount: z.number().nullable(),
    registeredAt: instant,
  })
  .meta({ id: 'ReattemptRegistrationDetail' });
export type RegistrationDetailDto = z.output<typeof registrationDetailSchema>;

// --- student: history ----------------------------------------------------------------------------

export const historyItemSchema = z.object({
  attemptNumber: z.number().int(),
  registrationId: z.uuid(),
  examId: z.uuid(),
  examName: z.string(),
  attemptDate: instant.nullable(),
  attemptId: z.uuid().nullable(),
  status: z.enum(['REGISTERED', 'PENDING_PAYMENT', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
  score: z.number().nullable(),
  percentage: z.number().nullable(),
  result: z.enum(['QUALIFIED', 'NOT_QUALIFIED', 'DISQUALIFIED', 'PENDING']).nullable(),
  resultPublished: z.boolean(),
  rank: z.number().int().nullable(),
});
export type HistoryItemDto = z.output<typeof historyItemSchema>;
