import { z } from 'zod';

import {
  pageMetaSchema,
  paginationQuerySchema,
  sortQuerySchema,
} from '../../common/http/pagination.js';
import { idSchema } from '../../common/validation/schemas.js';

/** API contract for central student management (ADR 0010). Bodies are strict. */

export const STUDENT_STATUSES = ['ACTIVE', 'PENDING_PAYMENT', 'DEACTIVATED', 'MERGED'] as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[number];

export const STUDENT_ACTIONS = ['EDIT', 'DEACTIVATE', 'REACTIVATE', 'MERGE'] as const;
export type StudentAction = (typeof STUDENT_ACTIONS)[number];

const isoDate = z.iso.date({ error: 'Use the format YYYY-MM-DD.' });
const grade = z
  .int()
  .min(1, { error: 'Grade must be 1–12.' })
  .max(12, { error: 'Grade must be 1–12.' });
const reason = z
  .string()
  .trim()
  .min(5, { error: 'Give a reason of at least 5 characters.' })
  .max(500);

const refSchema = z.object({ id: idSchema, name: z.string() });
const schoolRef = z.object({ id: idSchema, name: z.string(), code: z.string() });

export const studentSummarySchema = z
  .object({
    id: idSchema,
    name: z.string(),
    email: z.string(),
    mobile: z.string(),
    school: schoolRef.nullable(),
    /** Typed by the student when their school was not listed. */
    schoolNameOther: z.string().nullable(),
    category: refSchema.nullable(),
    categoryStatus: z.enum(['ASSIGNED', 'PENDING_REVIEW']),
    grade: z.int(),
    status: z.enum(STUDENT_STATUSES),
    registeredAt: z.iso.datetime(),
  })
  .meta({ id: 'StudentSummary' });

export type StudentSummaryDto = z.infer<typeof studentSummarySchema>;

export const studentDetailSchema = studentSummarySchema
  .extend({
    dateOfBirth: isoDate,
    ageAtRegistration: z.int(),
    gender: z.string(),
    parentGuardianName: z.string(),
    address: z.string(),
    emailVerified: z.boolean(),
    mobileVerified: z.boolean(),
    categoryReviewReason: z.string().nullable(),
    deactivation: z
      .object({ at: z.iso.datetime(), reason: z.string().nullable(), by: z.string().nullable() })
      .nullable(),
    mergedInto: refSchema.extend({ mergedAt: z.iso.datetime() }).nullable(),
    pendingChangeRequestId: idSchema.nullable(),
    updatedAt: z.iso.datetime(),
    allowedActions: z.array(z.enum(STUDENT_ACTIONS)),
  })
  .meta({ id: 'StudentDetail' });

export type StudentDetailDto = z.infer<typeof studentDetailSchema>;

export const STUDENT_SORT_FIELDS = ['name', 'email', 'grade', 'registeredAt'] as const;

export const listStudentsQuerySchema = paginationQuerySchema
  .extend({
    name: z.string().trim().max(100).optional(),
    email: z.string().trim().max(254).optional(),
    /** Digits are matched anywhere in the stored number. */
    mobile: z.string().trim().max(20).optional(),
    schoolId: idSchema.optional(),
    /** A category id, or PENDING_REVIEW for students without one. */
    category: z.union([idSchema, z.literal('PENDING_REVIEW')]).optional(),
    grade: z.coerce.number().pipe(grade).optional(),
    status: z.enum(STUDENT_STATUSES).optional(),
    sort: sortQuerySchema(STUDENT_SORT_FIELDS, '-registeredAt'),
  })
  .strict();

export type ListStudentsQuery = z.infer<typeof listStudentsQuerySchema>;

export const studentPageSchema = z
  .object({ items: z.array(studentSummarySchema), page: pageMetaSchema })
  .meta({ id: 'StudentPage' });

export const studentParamsSchema = z.object({ id: idSchema });

// --- sections -------------------------------------------------------------------------------

const examRef = z.object({ id: idSchema, code: z.string(), title: z.string() });

export const studentPaymentSchema = z.object({
  id: idSchema,
  purpose: z.string(),
  exam: examRef.nullable(),
  amount: z.string(),
  amountRefunded: z.string(),
  currency: z.string(),
  status: z.string(),
  provider: z.string(),
  paidAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export const studentAttemptSchema = z.object({
  id: idSchema,
  exam: examRef,
  attemptNumber: z.int(),
  status: z.string(),
  startedAt: z.iso.datetime(),
  submittedAt: z.iso.datetime().nullable(),
  disqualifiedReason: z.string().nullable(),
});

export const studentResultSchema = z.object({
  id: idSchema,
  exam: examRef,
  attemptId: idSchema,
  marksObtained: z.string(),
  totalMarks: z.string(),
  percentage: z.string(),
  rank: z.int().nullable(),
  percentile: z.string().nullable(),
  grade: z.string().nullable(),
  outcome: z.string(),
  status: z.string(),
  publishedAt: z.iso.datetime().nullable(),
});

export const studentProctoringSchema = z.object({
  flaggedSnapshots: z.array(
    z.object({
      id: idSchema,
      attemptId: idSchema,
      exam: examRef,
      capturedAt: z.iso.datetime(),
      flags: z.array(z.string()),
      reviewStatus: z.string(),
      reviewNote: z.string().nullable(),
    }),
  ),
  events: z.array(
    z.object({
      id: idSchema,
      attemptId: idSchema,
      exam: examRef,
      eventType: z.string(),
      severity: z.string(),
      occurredAt: z.iso.datetime(),
    }),
  ),
  /** True when either list has more rows than it shows (newest first). */
  truncated: z.boolean(),
});

export const sectionSchema = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    /** True when more rows exist than the section shows (newest first). */
    truncated: z.boolean(),
  });

export const profileChangeEntrySchema = z.object({
  id: idSchema,
  source: z.enum(['ADMIN_EDIT', 'CHANGE_REQUEST']),
  changeRequestId: idSchema.nullable(),
  changes: z.array(
    z.object({
      field: z.enum(['dateOfBirth', 'grade', 'schoolId']),
      from: z.union([z.string(), z.number()]).nullable(),
      to: z.union([z.string(), z.number()]).nullable(),
    }),
  ),
  categoryBefore: z
    .object({ status: z.string(), id: z.string().nullable(), name: z.string().nullable() })
    .nullable(),
  categoryAfter: z
    .object({ status: z.string(), id: z.string().nullable(), name: z.string().nullable() })
    .nullable(),
  reason: z.string(),
  changedBy: z.object({ id: z.string().nullable(), name: z.string().nullable() }),
  createdAt: z.iso.datetime(),
});

export const studentHistorySchema = z
  .object({
    profileChanges: z.array(profileChangeEntrySchema),
    audit: z.object({
      available: z.boolean(),
      entries: z.array(
        z.object({
          id: idSchema,
          occurredAt: z.iso.datetime(),
          action: z.string(),
          outcome: z.string(),
          actor: z.object({
            type: z.string(),
            id: z.string().nullable(),
            name: z.string().nullable(),
          }),
          details: z.record(z.string(), z.unknown()),
        }),
      ),
    }),
  })
  .meta({ id: 'StudentHistory' });

// --- updates --------------------------------------------------------------------------------

export const updateStudentBodySchema = z
  .strictObject({
    dateOfBirth: isoDate.optional(),
    grade: grade.optional(),
    /** An active school of the organization. */
    schoolId: idSchema.optional(),
    reason,
  })
  .refine(
    (body) =>
      body.dateOfBirth !== undefined || body.grade !== undefined || body.schoolId !== undefined,
    { error: 'Change the date of birth, grade or school.' },
  )
  .meta({ id: 'UpdateStudentRequest' });

export type UpdateStudentBody = z.infer<typeof updateStudentBodySchema>;

export const categoryViewSchema = z.object({
  status: z.enum(['ASSIGNED', 'PENDING_REVIEW']),
  id: z.string().nullable(),
  name: z.string().nullable(),
});

export const updateStudentResultSchema = z
  .object({
    student: studentDetailSchema,
    updatedFields: z.array(z.enum(['dateOfBirth', 'grade', 'schoolId'])),
    categoryRecalculated: z.boolean(),
    categoryBefore: categoryViewSchema,
    categoryAfter: categoryViewSchema,
  })
  .meta({ id: 'UpdateStudentResult' });

export const statusBodySchema = z.strictObject({ reason }).meta({ id: 'StudentStatusRequest' });

export const statusResultSchema = z
  .object({ student: studentDetailSchema, changed: z.boolean(), sessionsRevoked: z.int() })
  .meta({ id: 'StudentStatusResult' });

// --- merge ----------------------------------------------------------------------------------

export const mergePreviewQuerySchema = z.strictObject({ sourceId: idSchema, targetId: idSchema });

export const mergeConflictSchema = z.object({
  code: z.enum(['SAME_EXAM_REGISTRATION', 'BOTH_PAID_REGISTRATION_FEE', 'ATTEMPT_IN_PROGRESS']),
  message: z.string(),
});

export const mergePreviewSchema = z
  .object({
    source: studentSummarySchema,
    target: studentSummarySchema,
    /** Rows that move from the source to the target. */
    toMove: z.record(z.string(), z.int()),
    conflicts: z.array(mergeConflictSchema),
    canMerge: z.boolean(),
  })
  .meta({ id: 'StudentMergePreview' });

export type MergePreviewDto = z.infer<typeof mergePreviewSchema>;

export const mergeBodySchema = z
  .strictObject({
    sourceStudentId: idSchema,
    targetStudentId: idSchema,
    reason,
    /** How the admin confirmed both accounts are the same person (e.g. documents checked). */
    identityVerification: z
      .string()
      .trim()
      .min(5, { error: 'Describe how the identity was verified.' })
      .max(500),
    /** Must be true: the admin confirmed the merge. */
    confirm: z.literal(true, { error: 'Confirm the merge.' }),
  })
  .meta({ id: 'StudentMergeRequest' });

export type MergeBody = z.infer<typeof mergeBodySchema>;

export const mergeResultSchema = z
  .object({
    mergeId: idSchema,
    target: studentDetailSchema,
    source: studentDetailSchema,
    moved: z.record(z.string(), z.int()),
  })
  .meta({ id: 'StudentMergeResult' });

// --- profile change requests ------------------------------------------------------------------

export const CHANGE_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;

export const changeRequestSchema = z
  .object({
    id: idSchema,
    student: z.object({
      id: idSchema,
      name: z.string(),
      email: z.string(),
      schoolName: z.string().nullable(),
    }),
    changes: z.array(
      z.object({
        field: z.enum(['dateOfBirth', 'grade', 'schoolId']),
        /** The value on the profile now. */
        current: z.union([z.string(), z.number()]).nullable(),
        requested: z.union([z.string(), z.number()]),
        /** School names for schoolId changes. */
        currentLabel: z.string().nullable(),
        requestedLabel: z.string().nullable(),
      }),
    ),
    studentNote: z.string().nullable(),
    status: z.enum(CHANGE_REQUEST_STATUSES),
    createdAt: z.iso.datetime(),
    decidedAt: z.iso.datetime().nullable(),
    decidedBy: z.string().nullable(),
    decisionReason: z.string().nullable(),
  })
  .meta({ id: 'ProfileChangeRequest' });

export type ChangeRequestDto = z.infer<typeof changeRequestSchema>;

export const listChangeRequestsQuerySchema = paginationQuerySchema
  .extend({ status: z.enum(CHANGE_REQUEST_STATUSES).default('PENDING') })
  .strict();

export type ListChangeRequestsQuery = z.infer<typeof listChangeRequestsQuerySchema>;

export const changeRequestPageSchema = z
  .object({ items: z.array(changeRequestSchema), page: pageMetaSchema })
  .meta({ id: 'ProfileChangeRequestPage' });

export const decisionBodySchema = z
  .strictObject({ decision: z.enum(['APPROVED', 'REJECTED']), reason })
  .meta({ id: 'ProfileChangeDecision' });

export type DecisionBody = z.infer<typeof decisionBodySchema>;

export const decisionResultSchema = z
  .object({
    request: changeRequestSchema,
    /** Set when the request was approved and applied. */
    update: updateStudentResultSchema.omit({ student: true }).nullable(),
  })
  .meta({ id: 'ProfileChangeDecisionResult' });

export const changeRequestParamsSchema = z.object({ requestId: idSchema });

/** Students: ask for a correction of their own profile. */
export const submitChangeRequestBodySchema = z
  .strictObject({
    dateOfBirth: isoDate.optional(),
    grade: grade.optional(),
    schoolId: idSchema.optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .refine(
    (body) =>
      body.dateOfBirth !== undefined || body.grade !== undefined || body.schoolId !== undefined,
    { error: 'Ask to change the date of birth, grade or school.' },
  )
  .meta({ id: 'SubmitProfileChangeRequest' });

export type SubmitChangeRequestBody = z.infer<typeof submitChangeRequestBodySchema>;

export const ownChangeRequestSchema = changeRequestSchema
  .omit({ decidedBy: true })
  .meta({ id: 'OwnProfileChangeRequest' });

export const studentOptionsSchema = z
  .object({
    categories: z.array(z.object({ id: idSchema, name: z.string(), isActive: z.boolean() })),
    grades: z.array(z.int()),
    statuses: z.array(z.enum(STUDENT_STATUSES)),
  })
  .meta({ id: 'StudentOptions' });
