import type { ReportingPeriod } from '../admin-dashboard/index.js';
import { todayInTimeZone } from '../auth/index.js';

/**
 * Revenue dashboard rules (ADR 0016). Everything here is pure: money arithmetic on decimal
 * strings, reporting buckets, and the fixed vocabulary of statuses and "not available" reasons.
 * Rules marked "to confirm" in docs/organization-revenue-api.md await finance sign-off.
 */

/** Every status of `payments.status` (migration 202612020010). */
export const PAYMENT_STATUSES = [
  'CREATED',
  'PENDING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Money that reached the organization (refunded later or not). */
export const COLLECTED_STATUSES: readonly PaymentStatus[] = [
  'SUCCEEDED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
];
export const PENDING_STATUSES: readonly PaymentStatus[] = ['CREATED', 'PENDING'];
export const FAILED_STATUSES: readonly PaymentStatus[] = ['FAILED', 'CANCELLED'];

export const STATUS_GROUPS = ['COLLECTED', 'PENDING', 'FAILED'] as const;
export type StatusGroup = (typeof STATUS_GROUPS)[number];

export function statusGroup(status: PaymentStatus): StatusGroup {
  if (COLLECTED_STATUSES.includes(status)) return 'COLLECTED';
  if (PENDING_STATUSES.includes(status)) return 'PENDING';
  return 'FAILED';
}

export const PAYMENT_PURPOSES = ['REGISTRATION_FEE', 'EXAM_FEE'] as const;
/** The story is about registration fees; `ALL` adds exam fees. To confirm. */
export const PURPOSE_FILTERS = [...PAYMENT_PURPOSES, 'ALL'] as const;
export type PurposeFilter = (typeof PURPOSE_FILTERS)[number];
export const DEFAULT_PURPOSE: PurposeFilter = 'REGISTRATION_FEE';

export const TREND_PERIODS = ['day', 'week', 'month'] as const;
export type TrendPeriod = (typeof TREND_PERIODS)[number];

/** A payment's charge without a gateway method, or no charge row at all. */
export const UNKNOWN_METHOD = 'unknown';

/** Default reporting period: the last 30 days ending today. To confirm. */
export const DEFAULT_PERIOD_DAYS = 30;

/** Why a figure is not reported. Never shown as zero (story §5, "unavailable, not zero"). */
export const UNAVAILABLE_REASONS = {
  NO_TAX_DATA: 'Payments do not record tax, so taxes collected cannot be reported.',
  NO_DISCOUNT_DATA: 'Payments do not record discounts or coupons.',
  NO_SETTLEMENT_DATA:
    'No gateway settlement reports are imported, so internal records cannot be reconciled.',
  NO_OFFLINE_PAYMENTS: 'Offline payments are not recorded; every payment goes through the gateway.',
  NO_SPONSOR_DATA:
    'Every payment is made by a student; school-sponsored payments are not recorded.',
  NO_EXAM_CYCLES: 'Exams are not grouped into cycles.',
  NO_REVERSAL_DATA: 'Payment reversals (chargebacks) are not recorded.',
} as const;
export type UnavailableReason = keyof typeof UNAVAILABLE_REASONS;

export function unavailable(reason: UnavailableReason) {
  return { available: false as const, reason, message: UNAVAILABLE_REASONS[reason] };
}

// --- money --------------------------------------------------------------------------------------

/**
 * Decimal strings ↔ integer minor units (2 decimal places, like `numeric(12, 2)`). BigInt keeps
 * sums exact; rounding is half away from zero ("half-up" for amounts), applied only when a value
 * has more than two decimals.
 */
export function toMinor(amount: string): bigint {
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) throw new Error(`not a decimal amount: ${amount}`);
  const [, sign, whole = '0', fraction = ''] = match;
  let minor = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  if (fraction.length > 2 && Number(fraction[2]) >= 5) minor += 1n;
  return sign ? -minor : minor;
}

export function fromMinor(minor: bigint): string {
  const negative = minor < 0n;
  const absolute = negative ? -minor : minor;
  const whole = absolute / 100n;
  const cents = (absolute % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${cents}`;
}

/** `2` decimal places, exact. */
export function money(amount: string | null | undefined): string {
  return fromMinor(toMinor(amount ?? '0'));
}

export function addMoney(...amounts: readonly string[]): string {
  return fromMinor(amounts.reduce((sum, amount) => sum + toMinor(amount), 0n));
}

export function subtractMoney(a: string, b: string): string {
  return fromMinor(toMinor(a) - toMinor(b));
}

// --- periods ------------------------------------------------------------------------------------

const DAY_MS = 86_400_000;

function utc(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The default period: {@link DEFAULT_PERIOD_DAYS} days ending today in `timeZone`. */
export function defaultPeriod(now: Date, timeZone: string): ReportingPeriod {
  const to = todayInTimeZone(now, timeZone);
  return { from: day(new Date(utc(to).getTime() - (DEFAULT_PERIOD_DAYS - 1) * DAY_MS)), to };
}

/** First day of the bucket that contains `date` (weeks start on Monday, like PostgreSQL). */
export function bucketStart(date: string, period: TrendPeriod): string {
  const value = utc(date);
  if (period === 'day') return date;
  if (period === 'week') {
    const sinceMonday = (value.getUTCDay() + 6) % 7;
    return day(new Date(value.getTime() - sinceMonday * DAY_MS));
  }
  return `${date.slice(0, 7)}-01`;
}

function nextBucket(start: string, period: TrendPeriod): string {
  const value = utc(start);
  if (period === 'day') return day(new Date(value.getTime() + DAY_MS));
  if (period === 'week') return day(new Date(value.getTime() + 7 * DAY_MS));
  return day(new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 1)));
}

export interface Bucket {
  /** Bucket key: first day of the day / week / month (may precede the range). */
  readonly key: string;
  /** The part of the reporting range this bucket covers, both days included. */
  readonly from: string;
  readonly to: string;
}

/** Every bucket touching `range`, in order, including empty ones. */
export function bucketsFor(range: ReportingPeriod, period: TrendPeriod): Bucket[] {
  const buckets: Bucket[] = [];
  for (let key = bucketStart(range.from, period); key <= range.to; key = nextBucket(key, period)) {
    const last = day(new Date(utc(nextBucket(key, period)).getTime() - DAY_MS));
    buckets.push({
      key,
      from: key < range.from ? range.from : key,
      to: last > range.to ? range.to : last,
    });
  }
  return buckets;
}
