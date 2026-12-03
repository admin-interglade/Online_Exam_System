import { z } from 'zod';

import { paginationQuerySchema } from '../../common/http/pagination.js';
import { PUBLIC_EXAM_STATUSES } from '../exams/index.js';

/**
 * Public website API contract (OES-29, OES-31). Field names match the frontend's parsers
 * (`oes-frontend/src/services/public-site`). Only public fields exist here: no internal ids of
 * people, no administrative fields, no unpublished data.
 */
const reference = z.object({ id: z.string(), name: z.string() });

export const registrationFeeSchema = z
  .object({ amount: z.number().min(0), currency: z.string().length(3) })
  .nullable()
  .meta({
    id: 'PublicRegistrationFee',
    description: 'The current registration fee, or null when none is published yet.',
  });

export const publicCategorySchema = z
  .object({ id: z.uuid(), name: z.string(), appliesTo: z.string() })
  .meta({ id: 'PublicCategory' });

export const publicExamScheduleSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    published: z.literal(true),
    level: reference,
    categories: z.array(reference),
    examStartsAt: z.iso.datetime(),
    examEndsAt: z.iso.datetime(),
    registrationOpensAt: z.iso.datetime().nullable(),
    registrationClosesAt: z.iso.datetime(),
    timeZone: z.string(),
    status: z.enum(PUBLIC_EXAM_STATUSES),
    canRegister: z.boolean(),
  })
  .meta({ id: 'PublicExamSchedule' });

const levelOrCategory = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .regex(/^[A-Za-z0-9_-]+$/, 'must be an id or a code');

export const examSchedulesQuerySchema = paginationQuerySchema.extend({
  /** Exam level id or code, e.g. LEVEL_1. */
  level: levelOrCategory.optional(),
  /** Student category id or code. */
  category: levelOrCategory.optional(),
  status: z.enum(PUBLIC_EXAM_STATUSES).optional(),
  /** Alias of `pageSize` (the API reference calls it `limit`). */
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ExamSchedulesQuery = z.infer<typeof examSchedulesQuerySchema>;

export const eligibilityOptionsSchema = z
  .object({
    grades: z.array(reference),
    examSpecific: z.boolean(),
    exams: z.array(reference),
  })
  .meta({ id: 'EligibilityOptions' });

export const eligibilityCheckBodySchema = z
  .strictObject({
    /** ISO "YYYY-MM-DD". */
    dateOfBirth: z.iso.date(),
    /** A grade id from `eligibility-options`, e.g. "5". */
    gradeId: z.string().trim().max(10),
    examId: z.uuid().nullable().optional(),
  })
  .meta({ id: 'EligibilityCheckRequest' });
export type EligibilityCheckBody = z.infer<typeof eligibilityCheckBodySchema>;

export const ELIGIBILITY_OUTCOMES = ['eligible', 'not-eligible', 'no-category'] as const;

export const eligibilityResultSchema = z
  .object({
    outcome: z.enum(ELIGIBILITY_OUTCOMES),
    category: z
      .object({ id: z.uuid(), name: z.string(), description: z.string().nullable() })
      .nullable(),
    explanation: z.string(),
    nextSteps: z.array(z.string()),
    canRegister: z.boolean(),
  })
  .meta({ id: 'EligibilityResult' });
export type EligibilityResultDto = z.infer<typeof eligibilityResultSchema>;
