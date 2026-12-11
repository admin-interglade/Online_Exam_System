import { z } from 'zod';

import {
  pageMetaSchema,
  paginationQuerySchema,
  sortQuerySchema,
} from '../../common/http/pagination.js';
import { emailSchema, text } from '../../common/validation/schemas.js';
import { FIELD_LIMITS, GENDERS, isValidMobile, MAX_GRADE, MIN_GRADE } from '../auth/index.js';

import { GUARDIAN_RELATIONSHIPS, SCHOOL_STUDENT_STATUSES } from './school-students.rules.js';

/**
 * API contract of school student registration and management (ADR 0013). The fields and limits
 * are the self-registration ones (`registerStudentBodySchema`, OES-33), minus what the school
 * decides for the student: the school (always the School Admin's) and the password (the student
 * sets it from the activation link).
 */

const mobileSchema = z
  .string()
  .max(FIELD_LIMITS.mobileInput)
  .refine(isValidMobile, {
    error: `Enter a mobile number with ${FIELD_LIMITS.mobileDigitsMin}–${FIELD_LIMITS.mobileDigitsMax} digits.`,
  });

/**
 * The student's details, shared by single registration and every bulk-upload row, so both apply
 * exactly the same field rules.
 */
export const studentFieldsSchema = z.strictObject({
  name: text(FIELD_LIMITS.name, FIELD_LIMITS.nameMin),
  dateOfBirth: z.iso.date({ error: 'Enter a valid date in the format YYYY-MM-DD.' }),
  grade: z.int().min(MIN_GRADE).max(MAX_GRADE),
  gender: z.enum(GENDERS),
  parentGuardianName: text(FIELD_LIMITS.parentGuardianName, FIELD_LIMITS.nameMin),
  email: emailSchema,
  mobile: mobileSchema,
  address: text(FIELD_LIMITS.address),
  /** Optional guardian contact details (kept with the consent record). */
  guardianEmail: emailSchema.nullish(),
  guardianMobile: mobileSchema.nullish(),
});

export type StudentFields = z.infer<typeof studentFieldsSchema>;

export const registerSchoolStudentBodySchema = studentFieldsSchema
  .extend({
    /**
     * Client-generated id of this submission. Sending the same id again (a retry after a lost
     * response) returns the student it created instead of a duplicate-account error.
     */
    requestId: z.uuid().optional(),
  })
  .meta({ id: 'RegisterSchoolStudentRequest' });

export type RegisterSchoolStudentBody = z.infer<typeof registerSchoolStudentBodySchema>;

const categorySchema = z.object({
  /** `PENDING_REVIEW`: no single category matched; a Portal Admin assigns one. */
  status: z.enum(['ASSIGNED', 'PENDING_REVIEW']),
  id: z.uuid().nullable(),
  name: z.string().nullable(),
  reviewReason: z.enum(['NO_MATCHING_CATEGORY', 'MULTIPLE_MATCHING_CATEGORIES']).nullable(),
});

const deliveryStatus = z.enum(['PENDING', 'SENT', 'FAILED', 'NOT_SENT']);

export const activationSchema = z.object({
  /** COMPLETED once the student has set a password (self-registered students: always). */
  status: z.enum(['PENDING', 'EXPIRED', 'COMPLETED']),
  expiresAt: z.string().nullable(),
  lastSentAt: z.string().nullable(),
  sendCount: z.number().int(),
  email: deliveryStatus.nullable(),
  sms: deliveryStatus.nullable(),
  canResend: z.boolean(),
  resendAvailableAt: z.string().nullable(),
});

export const consentSchema = z.object({
  /** `null` for students who registered themselves (no school consent record). */
  status: z.enum(['PENDING', 'GIVEN', 'NOT_REQUIRED']).nullable(),
  givenAt: z.string().nullable(),
  guardianName: z.string().nullable(),
  guardianRelationship: z.enum(GUARDIAN_RELATIONSHIPS).nullable(),
});

export const schoolStudentSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    mobile: z.string(),
    grade: z.number().int(),
    category: categorySchema,
    status: z.enum(SCHOOL_STUDENT_STATUSES),
    activation: z.enum(['PENDING', 'EXPIRED', 'COMPLETED']),
    consent: z.enum(['PENDING', 'GIVEN', 'NOT_REQUIRED']).nullable(),
    registeredBySchool: z.boolean(),
    registeredAt: z.string(),
  })
  .meta({ id: 'SchoolStudentSummary' });

export const schoolStudentAction = z.enum([
  'EDIT',
  'DEACTIVATE',
  'REACTIVATE',
  'RESEND_ACTIVATION',
]);

export const schoolStudentDetailSchema = schoolStudentSummarySchema
  .extend({
    dateOfBirth: z.string(),
    ageAtRegistration: z.number().int(),
    gender: z.enum(GENDERS),
    parentGuardianName: z.string(),
    guardianEmail: z.string().nullable(),
    guardianMobile: z.string().nullable(),
    address: z.string(),
    emailVerified: z.boolean(),
    mobileVerified: z.boolean(),
    school: z.object({ id: z.uuid(), name: z.string(), code: z.string().nullable() }),
    activationDetails: activationSchema,
    consentDetails: consentSchema,
    deactivation: z
      .object({ at: z.string(), reason: z.string().nullable(), by: z.string().nullable() })
      .nullable(),
    /** Email and mobile can be corrected only until the student activates the account. */
    contactEditable: z.boolean(),
    updatedAt: z.string(),
    allowedActions: z.array(schoolStudentAction),
  })
  .meta({ id: 'SchoolStudentDetail' });

export type SchoolStudentDetailDto = z.infer<typeof schoolStudentDetailSchema>;
export type SchoolStudentSummaryDto = z.infer<typeof schoolStudentSummarySchema>;
export type SchoolStudentAction = z.infer<typeof schoolStudentAction>;

export const registrationResultSchema = z
  .object({
    student: schoolStudentDetailSchema,
    /** True when `requestId` matched an earlier submission (nothing new was created). */
    replayed: z.boolean(),
    message: z.string(),
  })
  .meta({ id: 'SchoolStudentRegistrationResult' });

export const SCHOOL_STUDENT_SORT_FIELDS = ['name', 'grade', 'registeredAt'] as const;

export const listSchoolStudentsQuerySchema = paginationQuerySchema
  .extend({
    /** Name, email or mobile number (part of). */
    q: z.string().trim().max(100).optional(),
    grade: z.coerce.number().int().min(MIN_GRADE).max(MAX_GRADE).optional(),
    /** A category id, or `PENDING_REVIEW` for students waiting for a category. */
    category: z.union([z.uuid(), z.literal('PENDING_REVIEW')]).optional(),
    status: z.enum(SCHOOL_STUDENT_STATUSES).optional(),
    activation: z.enum(['PENDING', 'EXPIRED', 'COMPLETED']).optional(),
    consent: z.enum(['PENDING', 'GIVEN', 'NOT_REQUIRED']).optional(),
    sort: sortQuerySchema(SCHOOL_STUDENT_SORT_FIELDS, '-registeredAt'),
  })
  .strict();

export type ListSchoolStudentsQuery = z.infer<typeof listSchoolStudentsQuerySchema>;

export const schoolStudentPageSchema = z
  .object({ items: z.array(schoolStudentSummarySchema), page: pageMetaSchema })
  .meta({ id: 'SchoolStudentPage' });

export const schoolStudentParamsSchema = z.strictObject({ id: z.uuid() });

/** Only the fields sent change. DOB or grade changes re-run category assignment. */
export const updateSchoolStudentBodySchema = z
  .strictObject({
    name: studentFieldsSchema.shape.name.optional(),
    dateOfBirth: studentFieldsSchema.shape.dateOfBirth.optional(),
    grade: studentFieldsSchema.shape.grade.optional(),
    gender: studentFieldsSchema.shape.gender.optional(),
    parentGuardianName: studentFieldsSchema.shape.parentGuardianName.optional(),
    address: studentFieldsSchema.shape.address.optional(),
    guardianEmail: emailSchema.nullable().optional(),
    guardianMobile: mobileSchema.nullable().optional(),
    /** Allowed only while activation is pending (the activation link goes to the new address). */
    email: emailSchema.optional(),
    mobile: mobileSchema.optional(),
    reason: text(500, 3),
  })
  .refine((body) => Object.keys(body).some((key) => key !== 'reason'), {
    error: 'Change at least one field.',
  })
  .meta({ id: 'UpdateSchoolStudentRequest' });

export type UpdateSchoolStudentBody = z.infer<typeof updateSchoolStudentBodySchema>;

export const statusChangeBodySchema = z.strictObject({ reason: text(500, 3) });

export const updateResultSchema = z.object({
  student: schoolStudentDetailSchema,
  updatedFields: z.array(z.string()),
  categoryRecalculated: z.boolean(),
  categoryChanged: z.boolean(),
  /** True when the email or mobile changed and a new activation link was sent. */
  activationResent: z.boolean(),
});

export const statusChangeResultSchema = z.object({
  student: schoolStudentDetailSchema,
  changed: z.boolean(),
});

/** Routes without query parameters still reject unknown ones (a `schoolId` is never read). */
export const noQuerySchema = z.strictObject({});

export const categoryPreviewQuerySchema = z.strictObject({
  dateOfBirth: z.iso.date(),
  grade: z.coerce.number().int().min(MIN_GRADE).max(MAX_GRADE),
});

export const categoryPreviewSchema = z.object({
  age: z.number().int().nullable(),
  /** Why no category or age could be worked out (age outside the allowed range). */
  ageIssue: z.string().nullable(),
  category: categorySchema.nullable(),
  consentRequired: z.boolean().nullable(),
});

export const registrationOptionsSchema = z
  .object({
    school: z.object({
      id: z.uuid(),
      name: z.string(),
      code: z.string().nullable(),
      city: z.string().nullable(),
    }),
    grades: z.array(z.object({ value: z.number().int(), label: z.string() })),
    genders: z.array(z.object({ value: z.enum(GENDERS), label: z.string() })),
    ageRange: z.object({ min: z.number().int(), max: z.number().int() }),
    /** The date ages are counted on: the age cut-off date, or today when none is set. */
    ageAsOf: z.iso.date(),
    categories: z.array(z.object({ id: z.uuid(), name: z.string() })),
    statuses: z.array(z.enum(SCHOOL_STUDENT_STATUSES)),
    consent: z.object({
      /** Students younger than this need guardian consent (given at first sign-in). */
      requiredBelowAge: z.number().int(),
      capturedAt: z.literal('FIRST_LOGIN'),
    }),
    activation: z.object({
      channels: z.array(z.enum(['EMAIL', 'SMS'])),
      linkValidHours: z.number().int(),
    }),
  })
  .meta({ id: 'SchoolStudentRegistrationOptions' });

// --- the student's own consent (first sign-in) -----------------------------------------------

export const ownConsentSchema = z
  .object({
    status: z.enum(['PENDING', 'GIVEN', 'NOT_REQUIRED', 'NOT_APPLICABLE']),
    statement: z.string(),
    version: z.string(),
    relationships: z.array(z.enum(GUARDIAN_RELATIONSHIPS)),
    givenAt: z.string().nullable(),
    guardianName: z.string().nullable(),
    guardianRelationship: z.enum(GUARDIAN_RELATIONSHIPS).nullable(),
  })
  .meta({ id: 'GuardianConsent' });

export const giveConsentBodySchema = z
  .strictObject({
    guardianName: text(FIELD_LIMITS.parentGuardianName, FIELD_LIMITS.nameMin),
    guardianRelationship: z.enum(GUARDIAN_RELATIONSHIPS),
    /** Must be `true`: the guardian accepts the statement shown with `version`. */
    accepted: z.literal(true, { error: 'The guardian must accept the consent statement.' }),
    version: z.string().max(20),
  })
  .meta({ id: 'GiveGuardianConsentRequest' });

export type GiveConsentBody = z.infer<typeof giveConsentBodySchema>;
