import type { ErrorCode } from '../../common/errors/app-error.js';

import { maxMinor, minMinor, type Minor, percentOf, toMinor } from './money.js';
import type { DiscountType, PaymentRowStatus } from './payments.tables.js';

/**
 * Pure pricing and status rules of the student registration fee (docs/payments-api.md). No I/O:
 * the service loads the rows, these functions decide. Shared by validate-coupon and create-order
 * so the price the student is shown is the price they are charged.
 */

/** The gateway needs a positive amount: a coupon never brings the total below 1.00. */
export const MIN_TOTAL_MINOR: Minor = 100n;

/** Coupon codes are stored upper-case and matched case-insensitively. */
export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

export interface CouponRule {
  readonly id: string;
  readonly organizationId: string;
  readonly discountType: DiscountType;
  /** Percentage (0–100) or a flat amount in main units, as the database returns it. */
  readonly discountValue: string;
  readonly currency: string;
  readonly status: 'ACTIVE' | 'INACTIVE';
  /** `YYYY-MM-DD`, inclusive. */
  readonly validFrom: string;
  readonly validTo: string;
  readonly usageLimit: number | null;
  readonly usedCount: number;
  /** Empty = every school. */
  readonly schoolIds: readonly string[];
}

export interface CouponContext {
  readonly organizationId: string;
  readonly schoolId: string | null;
  /** Today in the organization's time zone, `YYYY-MM-DD`. */
  readonly today: string;
  readonly currency: string;
}

export type CouponCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: Extract<
        ErrorCode,
        'COUPON_NOT_FOUND' | 'COUPON_EXPIRED' | 'COUPON_NOT_ELIGIBLE' | 'COUPON_USAGE_LIMIT_REACHED'
      >;
    };

/**
 * Whether a coupon may be used now by this student. Another organization's coupon is "not found"
 * (no existence leak). Order matters: the most fundamental problem is reported first.
 */
export function checkCoupon(coupon: CouponRule | undefined, context: CouponContext): CouponCheck {
  if (!coupon || coupon.organizationId !== context.organizationId) {
    return { ok: false, code: 'COUPON_NOT_FOUND' };
  }
  if (coupon.status !== 'ACTIVE') return { ok: false, code: 'COUPON_EXPIRED' };
  // ISO dates compare correctly as strings.
  if (context.today < coupon.validFrom || context.today > coupon.validTo) {
    return { ok: false, code: 'COUPON_EXPIRED' };
  }
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
    return { ok: false, code: 'COUPON_USAGE_LIMIT_REACHED' };
  }
  if (
    coupon.schoolIds.length > 0 &&
    (context.schoolId === null || !coupon.schoolIds.includes(context.schoolId))
  ) {
    return { ok: false, code: 'COUPON_NOT_ELIGIBLE' };
  }
  if (coupon.discountType === 'FLAT' && coupon.currency !== context.currency) {
    return { ok: false, code: 'COUPON_NOT_ELIGIBLE' };
  }
  return { ok: true };
}

export interface Quote {
  readonly baseMinor: Minor;
  readonly discountMinor: Minor;
  readonly totalMinor: Minor;
}

/**
 * The amount to pay. PERCENTAGE uses `percentOf` (half-up to the minor unit); FLAT is the coupon
 * value. The discount is capped so the total stays at least `MIN_TOTAL_MINOR` (and never below
 * zero discount).
 */
export function quote(
  baseMinor: Minor,
  coupon: Pick<CouponRule, 'discountType' | 'discountValue'> | null,
): Quote {
  if (!coupon) return { baseMinor, discountMinor: 0n, totalMinor: baseMinor };
  const raw =
    coupon.discountType === 'PERCENTAGE'
      ? percentOf(baseMinor, coupon.discountValue)
      : toMinor(coupon.discountValue);
  const cap = maxMinor(0n, baseMinor - MIN_TOTAL_MINOR);
  const discountMinor = maxMinor(0n, minMinor(raw, cap));
  return { baseMinor, discountMinor, totalMinor: baseMinor - discountMinor };
}

// --- status mapping ------------------------------------------------------------------------

/** One attempt, as the verify and status endpoints report it. */
export type AttemptStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'ABANDONED';
/** A payment history row. */
export type HistoryStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'REFUNDED';
/** The registration-fee page. REFUNDED: the fee was paid and then fully refunded. */
export type FeeStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'REFUNDED';

export const PAID_STATUSES: readonly PaymentRowStatus[] = ['SUCCEEDED', 'PARTIALLY_REFUNDED'];

export function isPaid(status: PaymentRowStatus): boolean {
  return PAID_STATUSES.includes(status);
}

/** Status endpoint / verify. A fully refunded fee is no longer a valid payment: FAILED. */
export function attemptStatus(status: PaymentRowStatus): AttemptStatus {
  switch (status) {
    case 'SUCCEEDED':
    case 'PARTIALLY_REFUNDED':
      return 'SUCCESS';
    case 'FAILED':
    case 'REFUNDED':
      return 'FAILED';
    case 'CANCELLED':
      return 'ABANDONED';
    default:
      return 'PENDING';
  }
}

/** Payment history. CANCELLED (abandoned or superseded) attempts are shown as FAILED. */
export function historyStatus(status: PaymentRowStatus): HistoryStatus {
  switch (status) {
    case 'SUCCEEDED':
    case 'PARTIALLY_REFUNDED':
      return 'SUCCESS';
    case 'REFUNDED':
      return 'REFUNDED';
    case 'FAILED':
    case 'CANCELLED':
      return 'FAILED';
    default:
      return 'PENDING';
  }
}

/**
 * The fee page: SUCCESS when a paid registration fee exists, otherwise the latest attempt's
 * status (ABANDONED counts as FAILED), otherwise PENDING (nothing tried yet).
 */
export function feeStatus(
  paidExists: boolean,
  latest: PaymentRowStatus | null | undefined,
): FeeStatus {
  if (paidExists) return 'SUCCESS';
  if (!latest) return 'PENDING';
  if (latest === 'REFUNDED') return 'REFUNDED';
  const status = attemptStatus(latest);
  if (status === 'SUCCESS') return 'SUCCESS';
  return status === 'PENDING' ? 'PENDING' : 'FAILED';
}

/** Statuses a new order supersedes (marks CANCELLED) when a new Idempotency-Key arrives. */
export const OPEN_STATUSES: readonly PaymentRowStatus[] = ['CREATED', 'PENDING'];

/** A FAILED or CANCELLED attempt may be retried. */
export function isRetryable(status: PaymentRowStatus): boolean {
  return status === 'FAILED' || status === 'CANCELLED';
}

/** `RCPT-2026-001001`: the year (organization time zone) and the zero-padded sequence value. */
export function formatReceiptNumber(year: string, sequence: number | string | bigint): string {
  return `RCPT-${year}-${String(sequence).padStart(6, '0')}`;
}
