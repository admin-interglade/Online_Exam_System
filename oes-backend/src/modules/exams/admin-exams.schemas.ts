import { z } from 'zod';

import { text } from '../../common/validation/schemas.js';

import { EXAM_STATUSES } from './exams.tables.js';

const age = z.number().int().min(0).max(100);
const marks = z.number().min(0).max(100_000).multipleOf(0.01);

const ageOrder = (body: { minAge?: number | null; maxAge?: number | null }) =>
  body.minAge == null || body.maxAge == null || body.minAge <= body.maxAge;
const ageOrderIssue = {
  error: 'The minimum age cannot be higher than the maximum age.',
  path: ['minAge'],
};
/** Ages are one pair: both numbers, or both absent/null. */
const agePair = (body: { minAge?: number | null; maxAge?: number | null }) =>
  (body.minAge === undefined) === (body.maxAge === undefined) &&
  (body.minAge === null) === (body.maxAge === null);
const agePairIssue = {
  error: 'Send the minimum and maximum age together.',
  path: ['maxAge'],
};

export const examParamsSchema = z.object({ id: z.uuid() });

/**
 * R21. A new exam is always created as DRAFT; scheduling and publishing are separate actions.
 * The ages optionally narrow the category's own range (they must lie within it).
 */
export const createExamBodySchema = z
  .strictObject({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9_-]{0,49}$/, { error: 'use letters, digits, - and _ (max 50)' }),
    title: text(200),
    description: text(2000).nullable().optional(),
    categoryId: z.uuid(),
    examLevelId: z.uuid(),
    minAge: age.nullable().optional(),
    maxAge: age.nullable().optional(),
    durationMinutes: z.number().int().min(1).max(1440),
    totalMarks: marks.positive(),
    passMarks: marks.nullable().optional(),
    /** A PUBLISHED ACTUAL exam template version of the same category and level. */
    templateVersionId: z.uuid().nullable().optional(),
    /** Whether phones may take the exam. Default true; tablets are never restricted. */
    mobileExamAllowed: z.boolean().optional(),
  })
  .refine(agePair, agePairIssue)
  .refine(ageOrder, ageOrderIssue)
  .meta({ id: 'CreateExam' });
export type CreateExamBody = z.infer<typeof createExamBodySchema>;

/**
 * R22. Only the fields sent change (the screen sends just `minAge` and `maxAge`). `null` ages
 * clear the exam's own limits so its category range applies. The code and publication status
 * are not changed here. `expectedUpdatedAt` turns a concurrent change into a 409.
 */
export const updateExamBodySchema = z
  .strictObject({
    title: text(200),
    description: text(2000).nullable(),
    categoryId: z.uuid(),
    examLevelId: z.uuid(),
    minAge: age.nullable(),
    maxAge: age.nullable(),
    durationMinutes: z.number().int().min(1).max(1440),
    totalMarks: marks.positive(),
    passMarks: marks.nullable(),
    /** Links the exam to a template version, or clears the link (`null`). DRAFT exams only. */
    templateVersionId: z.uuid().nullable(),
    /**
     * Whether an exam of Level 2 or higher charges its exam fee before the first attempt
     * (docs/level-eligibility-api.md). Off by default.
     */
    feeRequiredForFirstAttempt: z.boolean(),
    /** Whether phones may take the exam; tablets are never restricted. */
    mobileExamAllowed: z.boolean(),
    /** Practice tests per student per day for the exam's category; 0 allows none. */
    practiceDailyLimit: z.number().int().min(0).max(1000),
    /** Switches the category's override on or off (off: the default limit applies). */
    practiceLimitEnabled: z.boolean(),
    expectedUpdatedAt: z.iso.datetime({ offset: true }),
  })
  .partial()
  .refine((body) => Object.keys(body).filter((key) => key !== 'expectedUpdatedAt').length > 0, {
    error: 'Change at least one field.',
  })
  .refine(agePair, agePairIssue)
  .refine(ageOrder, ageOrderIssue)
  .meta({ id: 'UpdateExam' });
export type UpdateExamBody = z.infer<typeof updateExamBodySchema>;

const range = z.object({ minAge: z.number().int(), maxAge: z.number().int() });

export const examConfigurationSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    /** Publication status of the exam. Unrelated to its category's active status. */
    status: z.enum(EXAM_STATUSES),
    categoryId: z.uuid(),
    category: z.object({
      id: z.uuid(),
      name: z.string(),
      active: z.boolean(),
      minAge: z.number().int(),
      maxAge: z.number().int(),
      minGrade: z.number().int(),
      maxGrade: z.number().int(),
    }),
    examLevelId: z.uuid(),
    /** The exam's own age limits; null when only its category's range applies. */
    minAge: z.number().int().nullable(),
    maxAge: z.number().int().nullable(),
    /** The ages eligibility checks actually use: the exam's own limits, else the category's. */
    effectiveAgeRange: range,
    durationMinutes: z.number().int(),
    totalMarks: z.number(),
    passMarks: z.number().nullable(),
    /** Whether the exam charges its exam fee before the first attempt (Level 2 and above). */
    feeRequiredForFirstAttempt: z.boolean(),
    /** Whether phones may start the exam (docs/exam-device-access-api.md). */
    mobileExamAllowed: z.boolean(),
    /** The category's practice daily-limit override; null when none is set. */
    practiceDailyLimit: z.number().int().nullable(),
    practiceLimitEnabled: z.boolean(),
    /** The template version the exam follows; null when it has none. */
    templateVersion: z
      .object({
        versionId: z.uuid(),
        templateId: z.uuid(),
        version: z.number().int(),
        name: z.string(),
        templateType: z.enum(['PRACTICE', 'ACTUAL']),
        status: z.enum(['DRAFT', 'PUBLISHED']),
      })
      .nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'ExamConfiguration' });
export type ExamConfigurationDto = z.infer<typeof examConfigurationSchema>;
