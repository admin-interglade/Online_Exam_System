import { z } from 'zod';

import { paginationQuerySchema } from '../../common/http/pagination.js';
import { idParamsSchema, text } from '../../common/validation/schemas.js';

import {
  CATEGORY_CODE_PATTERN,
  CATEGORY_DEFAULT_PRIORITY,
  CATEGORY_GRADES,
  CATEGORY_MAX_AGE,
  CATEGORY_MAX_PRIORITY,
  CATEGORY_STATUSES,
  isCalendarDate,
} from './student-category-rules.js';

const age = z.number().int().min(0).max(CATEGORY_MAX_AGE);
const grade = z
  .number()
  .int()
  .refine((value) => CATEGORY_GRADES.includes(value), { error: 'is not a supported grade' });
const calendarDate = z
  .string()
  .refine(isCalendarDate, { error: 'must be a valid date (YYYY-MM-DD)' });
const isoTimestamp = z.iso.datetime({ offset: true });

const editableFields = {
  name: text(100),
  minAge: age,
  maxAge: age,
  /** A combination of consecutive grades; stored as a range. */
  grades: z.array(grade).min(1).max(CATEGORY_GRADES.length),
  /** Date the ages are counted on. Stored as given; not yet used in age calculations. */
  ageCutoffDate: calendarDate.nullable(),
  /** Lower wins when a student matches several categories. */
  priority: z.number().int().min(1).max(CATEGORY_MAX_PRIORITY),
};

const ageOrder = (body: { minAge?: number; maxAge?: number }) =>
  body.minAge === undefined || body.maxAge === undefined || body.minAge <= body.maxAge;
const ageOrderIssue = {
  error: 'The minimum age cannot be higher than the maximum age.',
  path: ['minAge'],
};

export const createCategoryBodySchema = z
  .strictObject({
    ...editableFields,
    /** Short unique code; generated from the name when omitted. */
    code: z.string().trim().toUpperCase().regex(CATEGORY_CODE_PATTERN).optional(),
    ageCutoffDate: editableFields.ageCutoffDate.optional(),
    priority: editableFields.priority.default(CATEGORY_DEFAULT_PRIORITY),
    /** Whether the category can be used straight away. */
    active: z.boolean().default(true),
  })
  .refine(ageOrder, ageOrderIssue)
  .meta({ id: 'CreateStudentCategory' });
export type CreateCategoryBody = z.infer<typeof createCategoryBodySchema>;

/**
 * Edit. Only the fields sent change. The code and the active status are not editable here
 * (status has its own actions). `expectedUpdatedAt` guards against overwriting someone else's
 * change: a different value is a 409.
 */
export const updateCategoryBodySchema = z
  .strictObject({
    ...editableFields,
    expectedUpdatedAt: isoTimestamp,
  })
  .partial()
  .refine((body) => Object.keys(body).filter((key) => key !== 'expectedUpdatedAt').length > 0, {
    error: 'Change at least one field.',
  })
  .refine(ageOrder, ageOrderIssue)
  .meta({ id: 'UpdateStudentCategory' });
export type UpdateCategoryBody = z.infer<typeof updateCategoryBodySchema>;

export const categoryStatusBodySchema = z
  .strictObject({ expectedUpdatedAt: isoTimestamp.optional() })
  .meta({ id: 'StudentCategoryStatusChange' });
export type CategoryStatusBody = z.infer<typeof categoryStatusBodySchema>;

export const listCategoriesQuerySchema = paginationQuerySchema
  .extend({
    /** Case-insensitive part of the name or code. */
    q: z.string().trim().max(100).optional(),
    status: z.enum(CATEGORY_STATUSES).optional(),
    /** Categories whose age range includes this age. */
    age: z.coerce.number().int().min(0).max(CATEGORY_MAX_AGE).optional(),
    /** Categories whose grade range includes this grade. */
    grade: z.coerce.number().int().min(1).max(CATEGORY_GRADES.length).optional(),
  })
  .meta({ id: 'ListStudentCategoriesQuery' });
export type ListCategoriesQuery = z.infer<typeof listCategoriesQuerySchema>;

export const categoryParamsSchema = idParamsSchema;

export const categoryExamSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    /** The exam's publication status. Unrelated to the category's active status. */
    status: z.string(),
  })
  .meta({ id: 'StudentCategoryExam' });

export const categorySchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    minAge: z.number().int(),
    maxAge: z.number().int(),
    minGrade: z.number().int(),
    maxGrade: z.number().int(),
    grades: z.array(z.number().int()),
    ageCutoffDate: z.string().nullable(),
    priority: z.number().int(),
    /** The category's own status. Never derived from an exam's publication status. */
    status: z.enum(CATEGORY_STATUSES),
    active: z.boolean(),
    /** False for an inactive category: it cannot be assigned to new exams. */
    availableForNewExams: z.boolean(),
    examCount: z.number().int(),
    studentCount: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'StudentCategory' });
export type CategoryDto = z.infer<typeof categorySchema>;

export const categoryDetailSchema = categorySchema
  .extend({ exams: z.array(categoryExamSchema) })
  .meta({ id: 'StudentCategoryDetail' });
export type CategoryDetailDto = z.infer<typeof categoryDetailSchema>;
