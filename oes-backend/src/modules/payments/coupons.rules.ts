import { isCalendarDate } from './fee-configuration.rules.js';

/**
 * Pure coupon rules (docs/fee-configuration-api.md). No I/O: unit-tested directly.
 */

export const DISCOUNT_TYPES = ['PERCENTAGE', 'FLAT'] as const;
export type DiscountTypeValue = (typeof DISCOUNT_TYPES)[number];

/** Stored code: upper case, 3–40 of A–Z, 0–9, `_` and `-` (matches ck_coupons_code). */
export const COUPON_CODE_PATTERN = /^[A-Z0-9_-]{3,40}$/;

/** Largest usage limit accepted. */
export const MAX_USAGE_LIMIT = 1_000_000;

export function normalizeCouponCode(value: string): string {
  return value.trim().toUpperCase();
}

/** Issue text for a discount value, or null when it is acceptable for the type. */
export function discountValueIssue(type: DiscountTypeValue, value: number): string | null {
  if (!(value > 0)) return 'must be greater than 0';
  if (type === 'PERCENTAGE' && value > 100) return 'a percentage discount can be at most 100';
  return null;
}

/**
 * The calendar day of a coupon bound. The form sends ISO instants (from a `datetime-local`
 * input); the database stores whole days. A `YYYY-MM-DD` value is kept; an instant becomes its
 * calendar date in `timeZone` (the organization's local day). Returns null for anything else.
 */
export function toCouponDay(value: string, timeZone: string): string | null {
  if (isCalendarDate(value)) return value;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(time));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  const day = `${part('year')}-${part('month')}-${part('day')}`;
  return isCalendarDate(day) ? day : null;
}

/** Issue text when a new usage limit is below the redemptions already made, else null. */
export function usageLimitIssue(usageLimit: number | null, usedCount: number): string | null {
  if (usageLimit === null || usageLimit >= usedCount) return null;
  return `cannot be lower than the ${String(usedCount)} uses so far`;
}
