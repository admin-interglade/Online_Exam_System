import { z } from 'zod';

import { pageMetaSchema, paginationQuerySchema } from '../../common/http/pagination.js';
import { idSchema } from '../../common/validation/schemas.js';

import { SETTING_CATEGORIES, SETTING_DATA_TYPES } from './setting-catalog.js';

/** Configuration service API (ADR 0011). The `{ data }` envelope applies (ADR 0001). */

const settingValue = z.union([z.number(), z.boolean(), z.string()]);
const actor = z.object({ id: z.string().nullable(), name: z.string().nullable() });

export const configurationSettingSchema = z.object({
  key: z.string(),
  category: z.enum(SETTING_CATEGORIES),
  label: z.string(),
  description: z.string(),
  dataType: z.enum(SETTING_DATA_TYPES),
  /** The value in effect: the saved one, or the default when none is saved. */
  value: settingValue,
  isDefault: z.boolean(),
  defaultValue: settingValue,
  min: z.number().nullable(),
  max: z.number().nullable(),
  unit: z.string().nullable(),
  options: z.array(z.object({ value: z.string(), label: z.string() })).nullable(),
  maxLength: z.int().nullable(),
  sensitive: z.boolean(),
  restricted: z.boolean(),
  editable: z.boolean(),
  lockedReason: z.string().nullable(),
  inEffect: z.boolean(),
  effectNote: z.string().nullable(),
  updatedAt: z.iso.datetime().nullable(),
  updatedBy: actor.nullable(),
});

export type ConfigurationSettingDto = z.infer<typeof configurationSettingSchema>;

export const configurationSchema = z
  .object({
    categories: z.array(z.object({ category: z.enum(SETTING_CATEGORIES), label: z.string() })),
    settings: z.array(configurationSettingSchema),
  })
  .meta({ id: 'Configuration' });

export const updateConfigurationBodySchema = z
  .strictObject({
    settings: z
      .array(
        z.strictObject({
          key: z.string().max(100),
          /** `null` removes the saved value, so the default applies again. */
          value: settingValue.nullable(),
        }),
      )
      .min(1)
      .max(50)
      .refine((items) => new Set(items.map((item) => item.key)).size === items.length, {
        error: 'Each setting may appear once.',
      }),
    /** Must be true when a sensitive setting changes (the admin confirmed it). */
    acknowledgeSensitive: z.boolean().default(false),
  })
  .meta({ id: 'UpdateConfigurationRequest' });

export type UpdateConfigurationBody = z.infer<typeof updateConfigurationBodySchema>;

export const validationResultSchema = z
  .object({
    valid: z.boolean(),
    errors: z.array(z.object({ key: z.string(), issue: z.string() })),
    /** Changed keys that are sensitive (the admin must confirm them). */
    sensitiveKeys: z.array(z.string()),
  })
  .meta({ id: 'ConfigurationValidation' });

export const updateResultSchema = z
  .object({
    changeSetId: idSchema.nullable(),
    updatedCount: z.int(),
    updatedAt: z.iso.datetime().nullable(),
    configuration: configurationSchema,
  })
  .meta({ id: 'UpdateConfigurationResult' });

export const historyQuerySchema = paginationQuerySchema
  .extend({
    key: z.string().trim().max(100).optional(),
    administratorId: idSchema.optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    outcome: z.enum(['SUCCESS', 'FAILURE']).optional(),
  })
  .strict();

export type HistoryQuery = z.infer<typeof historyQuerySchema>;

export const historyPageSchema = z
  .object({
    items: z.array(
      z.object({
        id: idSchema,
        changeSetId: idSchema,
        key: z.string(),
        label: z.string(),
        /** Null for restricted settings (never shown) or when there was no saved value. */
        previousValue: settingValue.nullable(),
        newValue: settingValue.nullable(),
        restricted: z.boolean(),
        outcome: z.enum(['SUCCESS', 'FAILURE']),
        failureReason: z.string().nullable(),
        administrator: actor,
        changedAt: z.iso.datetime(),
      }),
    ),
    page: pageMetaSchema,
    /** Everyone who appears in the history, for the administrator filter. */
    administrators: z.array(z.object({ id: idSchema, name: z.string().nullable() })),
  })
  .meta({ id: 'ConfigurationHistoryPage' });

export const maintenanceBannerSchema = z
  .object({ enabled: z.boolean(), message: z.string().nullable() })
  .meta({ id: 'MaintenanceBanner' });
