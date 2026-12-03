import { z } from 'zod';

import { paginationQuerySchema, sortQuerySchema } from '../../common/http/pagination.js';
import { PASSWORD_POLICY } from '../../common/security/password.js';
import { emailSchema, idSchema, text } from '../../common/validation/schemas.js';

import { USERNAME_PATTERN } from './login-identifier.js';
import { FIELD_LIMITS, isValidMobile } from './registration.rules.js';

/** School Admin accounts and their invitations (school onboarding, ADR 0008). */

export const INVITATION_STATUSES = ['PENDING', 'SENT', 'FAILED', 'EXPIRED', 'ACCEPTED'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

const mobileSchema = z
  .string()
  .max(FIELD_LIMITS.mobileInput)
  .refine(isValidMobile, {
    error: `Enter a mobile number with ${String(FIELD_LIMITS.mobileDigitsMin)}–${String(FIELD_LIMITS.mobileDigitsMax)} digits.`,
  });

export const createSchoolAdminBodySchema = z
  .strictObject({
    name: text(FIELD_LIMITS.name, FIELD_LIMITS.nameMin),
    email: emailSchema,
    mobile: mobileSchema,
    /** Optional sign-in name; same rules as everywhere else. */
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(USERNAME_PATTERN, {
        error: '3–50 characters, starting with a letter (a–z, 0–9, ".", "_", "-").',
      })
      .nullable()
      .default(null),
  })
  .meta({ id: 'CreateSchoolAdminRequest' });

export type CreateSchoolAdminBody = z.infer<typeof createSchoolAdminBodySchema>;

export const invitationSchema = z
  .object({
    status: z.enum(INVITATION_STATUSES),
    expiresAt: z.iso.datetime(),
    sendCount: z.int(),
    lastSentAt: z.iso.datetime().nullable(),
    lastFailureAt: z.iso.datetime().nullable(),
    acceptedAt: z.iso.datetime().nullable(),
    /** Whether `POST …/invitation` would send it now (not accepted, cooldown over). */
    canResend: z.boolean(),
    /** When the cooldown ends, if it is running. */
    resendAvailableAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'AccountInvitation' });

export type InvitationDto = z.infer<typeof invitationSchema>;

export const schoolAdminSchema = z
  .object({
    id: idSchema,
    role: z.literal('SCHOOL_ADMIN'),
    schoolId: idSchema,
    name: z.string().nullable(),
    email: z.string(),
    mobile: z.string(),
    username: z.string().nullable(),
    accountStatus: z.string(),
    createdAt: z.iso.datetime(),
    lastLoginAt: z.iso.datetime().nullable(),
    /** Null for accounts provisioned without an invitation (e.g. by the CLI). */
    invitation: invitationSchema.nullable(),
  })
  .meta({ id: 'SchoolAdmin' });

export type SchoolAdminDto = z.infer<typeof schoolAdminSchema>;

export const createSchoolAdminResultSchema = z
  .object({
    admin: schoolAdminSchema,
    /** True when this exact admin already existed for the school (a retried submit). */
    replayed: z.boolean(),
  })
  .meta({ id: 'CreateSchoolAdminResult' });

export const schoolAdminParamsSchema = z.object({ id: idSchema, userId: idSchema });

// --- PUBLIC POST /auth/invitations/accept ---------------------------------------------------

export const acceptInvitationBodySchema = z
  .strictObject({
    token: z.string().min(1).max(128),
    newPassword: z
      .string()
      .min(PASSWORD_POLICY.minLength, {
        error: `Use at least ${String(PASSWORD_POLICY.minLength)} characters.`,
      })
      .max(PASSWORD_POLICY.maxLength),
    confirmPassword: z.string().max(PASSWORD_POLICY.maxLength),
  })
  .superRefine((body, ctx) => {
    if (body.newPassword !== body.confirmPassword) {
      ctx.addIssue({
        code: 'custom',
        path: ['confirmPassword'],
        message: 'Passwords do not match.',
      });
    }
  })
  .meta({ id: 'AcceptInvitationRequest' });

export type AcceptInvitationBody = z.infer<typeof acceptInvitationBodySchema>;

export const acceptInvitationResultSchema = z
  .object({ status: z.literal('INVITATION_ACCEPTED'), nextStep: z.literal('SIGN_IN') })
  .meta({ id: 'AcceptInvitationResult' });

// --- School Admin management (ADR 0009) ---------------------------------------------------

export const SCHOOL_ADMIN_STATUSES = ['ACTIVE', 'DEACTIVATED'] as const;
export type SchoolAdminStatus = (typeof SCHOOL_ADMIN_STATUSES)[number];

/**
 * Whether the account can actually sign in now, and if not, why. The account status alone does
 * not say it: a School Admin of a deactivated school, or one who has not accepted the
 * invitation yet, cannot sign in either.
 */
export const SCHOOL_ADMIN_ACCESS = [
  'CAN_SIGN_IN',
  'INVITATION_PENDING',
  'SCHOOL_DEACTIVATED',
  'ACCOUNT_DEACTIVATED',
] as const;

export const SCHOOL_ADMIN_ACTIONS = [
  'EDIT',
  'DEACTIVATE',
  'REACTIVATE',
  'RESET_PASSWORD',
  'RESEND_INVITATION',
] as const;
export type SchoolAdminAction = (typeof SCHOOL_ADMIN_ACTIONS)[number];

export const schoolRefSchema = z.object({
  id: idSchema,
  name: z.string(),
  code: z.string(),
  status: z.enum(['ACTIVE', 'DEACTIVATED']),
});

export const schoolAdminAccountSchema = z
  .object({
    id: idSchema,
    name: z.string().nullable(),
    email: z.string(),
    mobile: z.string(),
    username: z.string().nullable(),
    /** Null only if the school no longer belongs to the organization (data repair needed). */
    school: schoolRefSchema.nullable(),
    status: z.enum(SCHOOL_ADMIN_STATUSES),
    access: z.enum(SCHOOL_ADMIN_ACCESS),
    invitation: invitationSchema.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    lastLoginAt: z.iso.datetime().nullable(),
    /** What the caller may do now, decided by the backend from status and rules. */
    allowedActions: z.array(z.enum(SCHOOL_ADMIN_ACTIONS)),
  })
  .meta({ id: 'SchoolAdminAccount' });

export type SchoolAdminAccountDto = z.infer<typeof schoolAdminAccountSchema>;

export const SCHOOL_ADMIN_SORT_FIELDS = ['name', 'email', 'updatedAt', 'createdAt'] as const;

export const schoolAdminAccountPageSchema = z
  .object({
    items: z.array(schoolAdminAccountSchema),
    page: z.object({
      page: z.int(),
      pageSize: z.int(),
      totalItems: z.int(),
      totalPages: z.int(),
    }),
  })
  .meta({ id: 'SchoolAdminAccountPage' });

export type SchoolAdminAccountPageDto = z.infer<typeof schoolAdminAccountPageSchema>;

export const createSchoolAdminAccountBodySchema = createSchoolAdminBodySchema
  .extend({ schoolId: idSchema })
  .meta({ id: 'CreateSchoolAdminAccountRequest' });

export type CreateSchoolAdminAccountBody = z.infer<typeof createSchoolAdminAccountBodySchema>;

export const updateSchoolAdminAccountBodySchema = z
  .strictObject({
    name: createSchoolAdminBodySchema.shape.name,
    email: emailSchema,
    mobile: mobileSchema,
    username: createSchoolAdminBodySchema.shape.username.unwrap().unwrap().nullable(),
    /** Moves the account to another active school of the organization. */
    schoolId: idSchema,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, { error: 'Change at least one field.' })
  .meta({ id: 'UpdateSchoolAdminAccountRequest' });

export type UpdateSchoolAdminAccountBody = z.infer<typeof updateSchoolAdminAccountBodySchema>;

export const statusChangeBodySchema = z
  .strictObject({ reason: z.string().trim().max(500).optional() })
  .meta({ id: 'SchoolAdminStatusChangeRequest' });

export const statusChangeResultSchema = z
  .object({
    account: schoolAdminAccountSchema,
    /** False when the account already had this status. */
    changed: z.boolean(),
    sessionsRevoked: z.int(),
  })
  .meta({ id: 'SchoolAdminStatusChangeResult' });

export const passwordResetTriggerResultSchema = z
  .object({
    /** SENT: the reset email was handed to the provider. FAILED: delivery failed; try again. */
    status: z.enum(['SENT', 'FAILED']),
    method: z.literal('email'),
    expiresAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'PasswordResetTriggerResult' });

export const auditEntrySchema = z
  .object({
    id: idSchema,
    occurredAt: z.iso.datetime(),
    action: z.string(),
    outcome: z.string(),
    actor: z.object({ type: z.string(), id: z.string().nullable(), name: z.string().nullable() }),
    details: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'AuditEntry' });

export const auditHistorySchema = z
  .object({
    /** False when this deployment keeps the audit trail only in logs (`AUDIT_SINK=log`). */
    available: z.boolean(),
    entries: z.array(auditEntrySchema),
  })
  .meta({ id: 'AuditHistory' });

export type AuditHistoryDto = z.infer<typeof auditHistorySchema>;

export const listSchoolAdminsQuerySchema = paginationQuerySchema
  .extend({
    /** Name or email, case-insensitive substring. */
    q: z.string().trim().max(100).optional(),
    schoolId: idSchema.optional(),
    status: z.enum(SCHOOL_ADMIN_STATUSES).optional(),
    sort: sortQuerySchema(SCHOOL_ADMIN_SORT_FIELDS, 'name'),
  })
  .strict();

export type ListSchoolAdminsQuery = z.infer<typeof listSchoolAdminsQuerySchema>;

export const schoolAdminIdParamsSchema = z.object({ id: idSchema });
