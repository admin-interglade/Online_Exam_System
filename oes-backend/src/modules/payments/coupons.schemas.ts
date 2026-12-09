import { z } from 'zod';

import { paginationQuerySchema } from '../../common/http/pagination.js';
import { idParamsSchema, isoDateTimeSchema } from '../../common/validation/schemas.js';

import {
  COUPON_CODE_PATTERN,
  DISCOUNT_TYPES,
  discountValueIssue,
  MAX_USAGE_LIMIT,
  normalizeCouponCode,
} from './coupons.rules.js';
import { CONFIG_STATUSES, isCalendarDate, moneySchema } from './fee-configuration.rules.js';

/** `YYYY-MM-DD` or an ISO instant (what the form sends); stored as the local calendar day. */
const couponBound = z
  .string()
  .trim()
  .max(40)
  .refine((value) => isCalendarDate(value) || isoDateTimeSchema.safeParse(value).success, {
    error: 'must be a date (YYYY-MM-DD) or an ISO 8601 date-time',
  });

/** POST and PUT body (PUT replaces every field). */
export const couponBodySchema = z
  .strictObject({
    code: z
      .string()
      .transform(normalizeCouponCode)
      .pipe(
        z.string().regex(COUPON_CODE_PATTERN, {
          error: 'use 3–40 letters, digits, hyphens or underscores',
        }),
      ),
    discountType: z.enum(DISCOUNT_TYPES),
    discountValue: moneySchema({ value: 0, inclusive: false }),
    validFrom: couponBound,
    validTo: couponBound,
    /** Null = unlimited. */
    usageLimit: z.number().int().min(1).max(MAX_USAGE_LIMIT).nullable(),
    /** Empty = every school of the organization. */
    schoolIds: z.array(z.uuid()).max(500),
    status: z.enum(CONFIG_STATUSES),
    expectedUpdatedAt: isoDateTimeSchema.optional(),
  })
  .refine((body) => discountValueIssue(body.discountType, body.discountValue) === null, {
    error: 'A percentage discount must be greater than 0 and at most 100.',
    path: ['discountValue'],
  })
  .meta({ id: 'CouponInput' });
export type CouponBody = z.infer<typeof couponBodySchema>;

export const couponStatusBodySchema = z
  .strictObject({
    status: z.enum(CONFIG_STATUSES),
    expectedUpdatedAt: isoDateTimeSchema.optional(),
  })
  .meta({ id: 'CouponStatusChange' });
export type CouponStatusBody = z.infer<typeof couponStatusBodySchema>;

export const listCouponsQuerySchema = paginationQuerySchema
  .extend({
    /** Case-insensitive part of the code. */
    q: z.string().trim().max(40).optional(),
    status: z.enum(CONFIG_STATUSES).optional(),
    discountType: z.enum(DISCOUNT_TYPES).optional(),
  })
  .meta({ id: 'ListCouponsQuery' });
export type ListCouponsQuery = z.infer<typeof listCouponsQuerySchema>;

export const couponParamsSchema = idParamsSchema;

export const couponSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    discountType: z.enum(DISCOUNT_TYPES),
    /** Percent (0–100] for PERCENTAGE, main units for FLAT. */
    discountValue: z.number(),
    currency: z.string(),
    /** Start of the first valid day in the organization's time zone (ISO instant, UTC). */
    validFrom: z.iso.datetime(),
    /** End of the last valid day in the organization's time zone (ISO instant, UTC). */
    validTo: z.iso.datetime(),
    /** The stored calendar days (`YYYY-MM-DD`). */
    validFromDate: z.string(),
    validToDate: z.string(),
    usageLimit: z.number().int().nullable(),
    usedCount: z.number().int(),
    schoolIds: z.array(z.uuid()),
    status: z.enum(CONFIG_STATUSES),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'Coupon' });
export type CouponDto = z.infer<typeof couponSchema>;
