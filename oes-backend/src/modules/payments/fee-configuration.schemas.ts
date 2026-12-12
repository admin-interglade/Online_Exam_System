import { z } from 'zod';

import { paginationQuerySchema } from '../../common/http/pagination.js';
import { idParamsSchema, isoDateTimeSchema } from '../../common/validation/schemas.js';

import {
  calendarDateSchema,
  CONFIG_STATUSES,
  EXAM_CYCLE_PATTERN,
  feePeriodOrder,
  moneySchema,
} from './fee-configuration.rules.js';

const examCycleId = z
  .string()
  .trim()
  .regex(EXAM_CYCLE_PATTERN, { error: 'use 1–64 letters, digits, dots, hyphens or underscores' });

/**
 * POST and PUT body (PUT replaces every field). Amounts are main units (1180, 99.5). The
 * currency is set by the backend (INR). `expectedUpdatedAt` (optional) refuses a stale edit.
 */
export const feeConfigurationBodySchema = z
  .strictObject({
    categoryId: z.uuid(),
    examCycleId,
    registrationFee: moneySchema({ value: 0, inclusive: false }),
    reattemptFee: moneySchema({ value: 0, inclusive: true }),
    effectiveFrom: calendarDateSchema,
    /** Null = open-ended. */
    effectiveTo: calendarDateSchema.nullable(),
    status: z.enum(CONFIG_STATUSES),
    expectedUpdatedAt: isoDateTimeSchema.optional(),
  })
  .refine(feePeriodOrder, {
    error: 'The end date cannot be before the start date.',
    path: ['effectiveTo'],
  })
  .meta({ id: 'FeeConfigurationInput' });
export type FeeConfigurationBody = z.infer<typeof feeConfigurationBodySchema>;

export const feeStatusBodySchema = z
  .strictObject({
    status: z.enum(CONFIG_STATUSES),
    expectedUpdatedAt: isoDateTimeSchema.optional(),
  })
  .meta({ id: 'FeeConfigurationStatusChange' });
export type FeeStatusBody = z.infer<typeof feeStatusBodySchema>;

export const listFeeConfigurationsQuerySchema = paginationQuerySchema
  .extend({
    categoryId: z.uuid().optional(),
    examCycleId: z.string().trim().max(64).optional(),
    status: z.enum(CONFIG_STATUSES).optional(),
  })
  .meta({ id: 'ListFeeConfigurationsQuery' });
export type ListFeeConfigurationsQuery = z.infer<typeof listFeeConfigurationsQuerySchema>;

export const feeConfigurationParamsSchema = idParamsSchema;

export const feeConfigurationSchema = z
  .object({
    id: z.uuid(),
    categoryId: z.uuid(),
    categoryName: z.string().nullable(),
    examCycleId: z.string(),
    /** Always null: there is no exam-cycle table, the id is the admin's code. */
    examCycleName: z.string().nullable(),
    registrationFee: z.number(),
    reattemptFee: z.number(),
    currency: z.string(),
    /** `YYYY-MM-DD`. */
    effectiveFrom: z.string(),
    /** `YYYY-MM-DD`; null = open-ended. */
    effectiveTo: z.string().nullable(),
    status: z.enum(CONFIG_STATUSES),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'FeeConfiguration' });
export type FeeConfigurationDto = z.infer<typeof feeConfigurationSchema>;

export const feeConfigurationOptionsSchema = z
  .object({
    categories: z.array(z.object({ id: z.uuid(), name: z.string(), active: z.boolean() })),
    /** Exam cycle codes already used by this organization's fees. */
    examCycles: z.array(z.object({ id: z.string() })),
  })
  .meta({ id: 'FeeConfigurationOptions' });
export type FeeConfigurationOptionsDto = z.infer<typeof feeConfigurationOptionsSchema>;
