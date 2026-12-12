import { z } from 'zod';

import { isMoneyNumber } from './money.js';

/**
 * Pure rules of the fee configuration and coupon admin (docs/fee-configuration-api.md). No I/O:
 * unit-tested directly.
 */

export const CONFIG_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type ConfigStatusValue = (typeof CONFIG_STATUSES)[number];

/** Largest amount accepted in a fee or a FLAT discount (main units). */
export const MAX_FEE_AMOUNT = 10_000_000;

/** Fees and FLAT coupons are in this currency (no multi-currency configuration yet). */
export const DEFAULT_CURRENCY = 'INR';

/**
 * There is no exam-cycle table: the cycle is an admin-chosen code such as `2026-27`.
 */
export const EXAM_CYCLE_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** A date period; `to` null means open-ended. Dates are `YYYY-MM-DD` (compare as strings). */
export interface DatePeriod {
  readonly from: string;
  readonly to: string | null;
}

/** True when two inclusive periods share at least one day. */
export function periodsOverlap(a: DatePeriod, b: DatePeriod): boolean {
  const aEndsBeforeB = a.to !== null && a.to < b.from;
  const bEndsBeforeA = b.to !== null && b.to < a.from;
  return !aEndsBeforeB && !bEndsBeforeA;
}

/** Key of the advisory lock that serialises fee changes of one category and exam cycle. */
export function feeLockKey(organizationId: string, categoryId: string, examCycleId: string) {
  return `fee-configurations:${organizationId}:${categoryId}:${examCycleId}`;
}

/** A JSON money amount in main units with at most two decimals. */
export function moneySchema(min: { value: number; inclusive: boolean }) {
  const base = z.number().max(MAX_FEE_AMOUNT, { error: `must be at most ${MAX_FEE_AMOUNT}` });
  return (min.inclusive ? base.min(min.value) : base.gt(min.value)).refine(isMoneyNumber, {
    error: 'must have at most two decimals',
  });
}

export const calendarDateSchema = z
  .string()
  .refine(isCalendarDate, { error: 'must be a valid date (YYYY-MM-DD)' });

/** Fields of a fee configuration as sent by the form (POST and PUT). */
export interface FeeConfigurationInputLike {
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
}

export const feePeriodOrder = (body: FeeConfigurationInputLike) =>
  body.effectiveTo === null || body.effectiveTo >= body.effectiveFrom;
