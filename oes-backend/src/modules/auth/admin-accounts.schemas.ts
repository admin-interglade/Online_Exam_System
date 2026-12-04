import { z } from 'zod';

import {
  pageMetaSchema,
  paginationQuerySchema,
  sortQuerySchema,
} from '../../common/http/pagination.js';
import { emailSchema, idSchema } from '../../common/validation/schemas.js';

import {
  ADMIN_ACTIONS,
  ADMIN_ROLES,
  ADMIN_SORT_FIELDS,
  ADMIN_STATUSES,
} from './admin-accounts.rules.js';
import { createSchoolAdminBodySchema, invitationSchema } from './school-admins.schemas.js';

/** API contract of central administrator management (`/api/v1/admin-users`, ADR 0017). */

export const listAdminUsersQuerySchema = paginationQuerySchema
  .extend({
    /** Name or email, case-insensitive substring. */
    q: z.string().trim().max(100).optional(),
    role: z.enum(ADMIN_ROLES).optional(),
    status: z.enum(ADMIN_STATUSES).optional(),
    sort: sortQuerySchema(ADMIN_SORT_FIELDS, 'name'),
  })
  .strict();

export type ListAdminUsersQuery = z.infer<typeof listAdminUsersQuerySchema>;

export const adminUserIdParamsSchema = z.strictObject({ id: idSchema });
export const noQuerySchema = z.strictObject({});

export const adminUserSchema = z
  .object({
    id: idSchema,
    name: z.string().nullable(),
    email: z.string(),
    mobile: z.string(),
    role: z.enum(ADMIN_ROLES),
    status: z.enum(ADMIN_STATUSES),
    invitation: invitationSchema.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    lastLoginAt: z.iso.datetime().nullable(),
    /** The signed-in admin's own account. */
    isSelf: z.boolean(),
    /**
     * The only Organization Admin of the organization who can sign in: it cannot be deactivated
     * or given another role until another Organization Admin has accepted their invitation.
     */
    lastActiveOrganizationAdmin: z.boolean(),
    /** Email and mobile can be corrected only until the invitation is accepted. */
    contactEditable: z.boolean(),
    allowedActions: z.array(z.enum(ADMIN_ACTIONS)),
  })
  .meta({ id: 'AdminUser' });

export type AdminUserDto = z.infer<typeof adminUserSchema>;

export const adminUserPageSchema = z
  .object({ items: z.array(adminUserSchema), page: pageMetaSchema })
  .meta({ id: 'AdminUserPage' });

export type AdminUserPageDto = z.infer<typeof adminUserPageSchema>;

export const inviteAdminUserBodySchema = z
  .strictObject({
    name: createSchoolAdminBodySchema.shape.name,
    email: emailSchema,
    /** Every account needs a unique mobile number (sign-in and verification codes). */
    mobile: createSchoolAdminBodySchema.shape.mobile,
    role: z.enum(ADMIN_ROLES),
  })
  .meta({ id: 'InviteAdminUserRequest' });

export type InviteAdminUserBody = z.infer<typeof inviteAdminUserBodySchema>;

export const inviteAdminUserResultSchema = z
  .object({
    account: adminUserSchema,
    /** True when this exact invitation already existed (a retried request); nothing was sent. */
    replayed: z.boolean(),
  })
  .meta({ id: 'InviteAdminUserResult' });

export const updateAdminUserBodySchema = z
  .strictObject({
    name: createSchoolAdminBodySchema.shape.name,
    email: emailSchema,
    mobile: createSchoolAdminBodySchema.shape.mobile,
    role: z.enum(ADMIN_ROLES),
    /** Recorded in the history with the change. */
    reason: z.string().trim().max(500).optional(),
  })
  .partial()
  .refine((body) => Object.keys(body).some((key) => key !== 'reason'), {
    error: 'Change at least one field.',
  })
  .meta({ id: 'UpdateAdminUserRequest' });

export type UpdateAdminUserBody = z.infer<typeof updateAdminUserBodySchema>;

export const adminStatusChangeBodySchema = z
  .strictObject({ reason: z.string().trim().max(500).optional() })
  .meta({ id: 'AdminUserStatusChangeRequest' });

export const adminStatusChangeResultSchema = z
  .object({
    account: adminUserSchema,
    /** False when the account already had this status. */
    changed: z.boolean(),
    sessionsRevoked: z.int(),
  })
  .meta({ id: 'AdminUserStatusChangeResult' });
