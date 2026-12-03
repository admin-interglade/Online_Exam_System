import { z } from 'zod';

import { idParamsSchema, text } from '../../common/validation/schemas.js';

import { SETTING_SCOPES } from './system-settings.tables.js';

/** Dotted, lower-case keys owned by a module, e.g. `auth.otp`, `exams.default-duration`. */
export const SETTING_KEY_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
/** Upper bound on a stored value (serialized JSON), so settings stay small. */
export const MAX_SETTING_VALUE_BYTES = 16_384;

/** Any JSON value. Modules validate their own keys when they read them. */
const settingValueSchema = z
  .unknown()
  .refine((value) => value !== undefined, { error: 'value is required' })
  .meta({ description: 'Any JSON value (object, array, string, number, boolean or null).' });

export const systemSettingSchema = z
  .object({
    id: z.uuid(),
    scope: z.enum(SETTING_SCOPES),
    organizationId: z.uuid().nullable(),
    schoolId: z.uuid().nullable(),
    key: z.string(),
    value: z.unknown(),
    description: z.string().nullable(),
    /** GLOBAL settings are managed by deployment, not through the API. */
    editable: z.boolean(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    createdBy: z.uuid().nullable(),
    updatedBy: z.uuid().nullable(),
  })
  .meta({ id: 'SystemSetting' });

export type SystemSettingDto = z.infer<typeof systemSettingSchema>;

export const listSystemSettingsQuerySchema = z.strictObject({
  scope: z.enum(SETTING_SCOPES).optional(),
  key: z.string().max(100).optional(),
});
export type ListSystemSettingsQuery = z.infer<typeof listSystemSettingsQuerySchema>;

export const createSystemSettingBodySchema = z
  .strictObject({
    scope: z.enum(['ORGANIZATION', 'SCHOOL']),
    /** Required for SCHOOL scope, forbidden for ORGANIZATION scope. */
    schoolId: z.uuid().optional(),
    key: z.string().max(100).regex(SETTING_KEY_PATTERN, 'must be dotted lower-case, e.g. auth.otp'),
    value: settingValueSchema,
    description: text(500).optional(),
  })
  .superRefine((body, ctx) => {
    if (body.scope === 'SCHOOL' && body.schoolId === undefined) {
      ctx.addIssue({ code: 'custom', path: ['schoolId'], message: 'required for SCHOOL scope' });
    }
    if (body.scope === 'ORGANIZATION' && body.schoolId !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['schoolId'],
        message: 'not allowed for ORGANIZATION scope',
      });
    }
  })
  .meta({ id: 'CreateSystemSettingRequest' });
export type CreateSystemSettingBody = z.infer<typeof createSystemSettingBodySchema>;

export const updateSystemSettingBodySchema = z
  .strictObject({
    value: settingValueSchema.optional(),
    description: text(500).nullable().optional(),
  })
  .refine((body) => body.value !== undefined || body.description !== undefined, {
    error: 'provide value or description',
  })
  .meta({ id: 'UpdateSystemSettingRequest' });
export type UpdateSystemSettingBody = z.infer<typeof updateSystemSettingBodySchema>;

export const systemSettingParamsSchema = idParamsSchema;
