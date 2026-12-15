import { z } from 'zod';

import { paginationQuerySchema } from '../../common/http/pagination.js';
import { text } from '../../common/validation/schemas.js';

import {
  DIFFICULTIES,
  QUESTION_BANK_LIMITS,
  REVIEW_DECISIONS,
  REVIEW_STATUSES,
  SKIP_REASONS,
} from './question-bank.rules.js';

/** API contract of question bank review (docs/question-bank-api.md). */

const reviewStatusSchema = z.enum(REVIEW_STATUSES);
const difficultySchema = z.enum(DIFFICULTIES);
const instant = z.iso.datetime({ offset: true });
const marks = z.number().positive().max(QUESTION_BANK_LIMITS.maxMarks).multipleOf(0.01);
const questionType = z.enum([
  'SINGLE_CHOICE',
  'MULTIPLE_CHOICE',
  'TRUE_FALSE',
  'NUMERIC',
  'SHORT_TEXT',
]);

export const questionParamsSchema = z.object({ questionId: z.uuid() });

export const listQuestionsQuerySchema = paginationQuerySchema.extend({
  reviewStatus: reviewStatusSchema.optional(),
  categoryId: z.uuid().optional(),
  /** Questions of exactly this level. */
  examLevelId: z.uuid().optional(),
  /**
   * Questions a template of this level may draw: the level's own and level-less ones (the
   * exam runner's rule). Ignored when `examLevelId` is given.
   */
  usableAtLevelId: z.uuid().optional(),
  difficulty: difficultySchema.optional(),
  /** One topic or a comma-separated list; matched trimmed and case-insensitively. */
  topic: z
    .string()
    .trim()
    .min(1)
    .max(QUESTION_BANK_LIMITS.maxTopicLength * 4)
    .optional(),
  importId: z.uuid().optional(),
  q: z.string().trim().min(1).max(QUESTION_BANK_LIMITS.maxSearchLength).optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type ListQuestionsQuery = z.infer<typeof listQuestionsQuerySchema>;

const refSchema = z.object({ id: z.uuid(), name: z.string() }).nullable();

export const questionSummarySchema = z
  .object({
    id: z.uuid(),
    /** The first characters of the question text. */
    stemPreview: z.string(),
    type: questionType,
    category: refSchema,
    examLevel: refSchema,
    difficulty: difficultySchema,
    topic: z.string().nullable(),
    marks: z.number(),
    reviewStatus: reviewStatusSchema,
    isActive: z.boolean(),
    /** The bulk import that created it, if any. */
    importId: z.uuid().nullable(),
    /** Set when import found a very similar question; the reviewer should compare them. */
    similarity: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'QuestionBankItem' });
export type QuestionSummaryDto = z.infer<typeof questionSummarySchema>;

export const questionDetailSchema = questionSummarySchema
  .extend({
    stem: z.string(),
    explanation: z.string().nullable(),
    /** NUMERIC questions: `{ value, answerType?, text?, tolerance? }`. Null for choice questions. */
    answerKey: z.record(z.string(), z.unknown()).nullable(),
    options: z.array(
      z.object({ position: z.number().int(), label: z.string(), isCorrect: z.boolean() }),
    ),
    /** An external https image URL given at import. */
    imageUrl: z.string().nullable(),
    /** True when an uploaded image is stored with the question (not downloadable here yet). */
    hasStoredImage: z.boolean(),
    review: z.object({
      reviewedBy: refSchema,
      reviewedAt: z.string().nullable(),
      reason: z.string().nullable(),
    }),
    /** Fields that can still change: everything before approval, only `isActive` after. */
    editableFields: z.array(z.string()),
  })
  .meta({ id: 'QuestionBankDetail' });
export type QuestionDetailDto = z.infer<typeof questionDetailSchema>;

export const questionOptionsSchema = z
  .object({
    categories: z.array(
      z.object({ id: z.uuid(), code: z.string(), name: z.string(), isActive: z.boolean() }),
    ),
    examLevels: z.array(
      z.object({ id: z.uuid(), code: z.string(), name: z.string(), isActive: z.boolean() }),
    ),
    topics: z.array(z.string()),
    reviewStatuses: z.array(reviewStatusSchema),
    difficulties: z.array(difficultySchema),
    /** Questions per review status in the organization. */
    statusCounts: z.record(reviewStatusSchema, z.number().int()),
  })
  .meta({ id: 'QuestionBankOptions' });
export type QuestionOptionsDto = z.infer<typeof questionOptionsSchema>;

export const updateQuestionBodySchema = z
  .strictObject({
    stem: text(QUESTION_BANK_LIMITS.maxStemLength).optional(),
    explanation: text(QUESTION_BANK_LIMITS.maxExplanationLength).nullable().optional(),
    difficulty: difficultySchema.optional(),
    topic: text(QUESTION_BANK_LIMITS.maxTopicLength).nullable().optional(),
    examLevelId: z.uuid().nullable().optional(),
    marks: marks.optional(),
    isActive: z.boolean().optional(),
    /** `updatedAt` of the question as read; a newer one is a 409. */
    expectedUpdatedAt: instant,
  })
  .refine((body) => Object.keys(body).some((key) => key !== 'expectedUpdatedAt'), {
    error: 'Change at least one field.',
  })
  .meta({ id: 'UpdateQuestionBankItem' });
export type UpdateQuestionBody = z.infer<typeof updateQuestionBodySchema>;

export const reviewQuestionsBodySchema = z
  .strictObject({
    questionIds: z
      .array(z.uuid())
      .min(1)
      .max(QUESTION_BANK_LIMITS.maxReviewBatch)
      .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, {
        error: 'List each question once.',
      }),
    decision: z.enum(REVIEW_DECISIONS),
    /** Required to reject; optional note when approving. */
    reason: text(QUESTION_BANK_LIMITS.maxReasonLength).optional(),
  })
  .refine((body) => body.decision !== 'REJECT' || body.reason !== undefined, {
    error: 'Give a reason for rejecting.',
    path: ['reason'],
  })
  .meta({ id: 'ReviewQuestions' });
export type ReviewQuestionsBody = z.infer<typeof reviewQuestionsBodySchema>;

export const reviewResultSchema = z
  .object({
    decision: z.enum(REVIEW_DECISIONS),
    updatedCount: z.number().int(),
    skippedCount: z.number().int(),
    results: z.array(
      z.object({
        questionId: z.uuid(),
        outcome: z.enum(['UPDATED', 'SKIPPED']),
        /** The status after the request (null when the question was not found). */
        reviewStatus: reviewStatusSchema.nullable(),
        skipReason: z.enum(Object.keys(SKIP_REASONS) as [keyof typeof SKIP_REASONS]).nullable(),
        message: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: 'ReviewQuestionsResult' });
export type ReviewResultDto = z.infer<typeof reviewResultSchema>;
