import type { Minor } from './money.js';
import type { PaymentRowStatus } from './payments.tables.js';

/**
 * Pure rules for Organization Admin payment management (docs/admin-payments-api.md): how stored
 * payment statuses are shown, the refund status, the refundable balance and the retry / refund
 * eligibility flags. No I/O here, so every rule is unit tested.
 */

export const ADMIN_PAYMENT_STATUSES = [
  'PENDING',
  'SUCCESS',
  'FAILED',
  'ABANDONED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;
export type AdminPaymentStatus = (typeof ADMIN_PAYMENT_STATUSES)[number];

export const PAYMENT_REFUND_STATUSES = [
  'NOT_APPLICABLE',
  'NOT_REFUNDED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;
export type PaymentRefundStatus = (typeof PAYMENT_REFUND_STATUSES)[number];

export const REFUND_STATUSES = ['PENDING', 'SUCCESS', 'FAILED'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

/** Stored statuses meaning the money was received (part of it may have been refunded since). */
export const PAID_STATUSES: readonly PaymentRowStatus[] = [
  'SUCCEEDED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
];

/** Stored statuses a refund may be started from. */
export const REFUNDABLE_STATUSES: readonly PaymentRowStatus[] = ['SUCCEEDED', 'PARTIALLY_REFUNDED'];

/** Stored statuses that still wait for the student or the gateway. */
export const OPEN_STATUSES: readonly PaymentRowStatus[] = ['CREATED', 'PENDING'];

const API_BY_ROW: Readonly<Record<PaymentRowStatus, AdminPaymentStatus>> = {
  CREATED: 'PENDING',
  PENDING: 'PENDING',
  SUCCEEDED: 'SUCCESS',
  FAILED: 'FAILED',
  CANCELLED: 'ABANDONED',
  PARTIALLY_REFUNDED: 'PARTIALLY_REFUNDED',
  REFUNDED: 'REFUNDED',
};

/** Stored status → the status Organization Admins see. */
export function adminPaymentStatus(status: PaymentRowStatus): AdminPaymentStatus {
  return API_BY_ROW[status];
}

/** A stored or event status shown to admins: known payment statuses are mapped, others kept. */
export function displayStatus(status: string): string {
  return status in API_BY_ROW ? API_BY_ROW[status as PaymentRowStatus] : status;
}

/** The stored statuses a `paymentStatus` filter selects. */
export function rowStatusesFor(status: AdminPaymentStatus): PaymentRowStatus[] {
  return (Object.keys(API_BY_ROW) as PaymentRowStatus[]).filter(
    (row) => API_BY_ROW[row] === status,
  );
}

/** The stored statuses a `refundStatus` filter selects. */
export function rowStatusesForRefundStatus(status: PaymentRefundStatus): PaymentRowStatus[] {
  switch (status) {
    case 'NOT_APPLICABLE':
      return ['CREATED', 'PENDING', 'FAILED', 'CANCELLED'];
    case 'NOT_REFUNDED':
      return ['SUCCEEDED'];
    case 'PARTIALLY_REFUNDED':
      return ['PARTIALLY_REFUNDED'];
    case 'REFUNDED':
      return ['REFUNDED'];
  }
}

/** Refund status of a payment: not applicable until it is paid. */
export function refundStatusOf(status: PaymentRowStatus): PaymentRefundStatus {
  switch (status) {
    case 'SUCCEEDED':
      return 'NOT_REFUNDED';
    case 'PARTIALLY_REFUNDED':
      return 'PARTIALLY_REFUNDED';
    case 'REFUNDED':
      return 'REFUNDED';
    default:
      return 'NOT_APPLICABLE';
  }
}

export interface BalanceInput {
  /** What the student paid (the payment amount), when the payment is paid. */
  readonly capturedMinor: Minor;
  /** Refunds the gateway processed (`payments.amount_refunded`). */
  readonly refundedMinor: Minor;
  /** Refunds requested and not yet settled (PENDING rows of `payment_refunds`). */
  readonly pendingMinor: Minor;
}

/** What may still be refunded: captured − refunded − pending, never below zero. */
export function refundableBalance(input: BalanceInput): Minor {
  const balance = input.capturedMinor - input.refundedMinor - input.pendingMinor;
  return balance > 0n ? balance : 0n;
}

/** A refund can be started: the payment is (partly) kept and a balance remains. */
export function isRefundAllowed(status: PaymentRowStatus, balance: Minor): boolean {
  return REFUNDABLE_STATUSES.includes(status) && balance > 0n;
}

/**
 * The student may pay again from their own page: this attempt failed or was abandoned and they
 * have no successful payment for the same fee.
 */
export function isRetryAllowed(status: PaymentRowStatus, hasSuccessfulPayment: boolean): boolean {
  return (status === 'FAILED' || status === 'CANCELLED') && !hasSuccessfulPayment;
}

/** Status of the payment after `refundedMinor` in total was refunded. */
export function statusAfterRefund(amountMinor: Minor, refundedMinor: Minor): PaymentRowStatus {
  return refundedMinor >= amountMinor ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
}

export type RefundCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'NOT_ELIGIBLE' | 'EXCEEDS_BALANCE' };

/** Whether `amountMinor` may be refunded from a payment in `status` with `balance` left. */
export function checkRefund(
  status: PaymentRowStatus,
  amountMinor: Minor,
  balance: Minor,
): RefundCheck {
  if (!REFUNDABLE_STATUSES.includes(status)) return { ok: false, reason: 'NOT_ELIGIBLE' };
  if (amountMinor <= 0n || amountMinor > balance) return { ok: false, reason: 'EXCEEDS_BALANCE' };
  return { ok: true };
}

/** `LIKE` pattern for a free-text search, with the wildcards of the input escaped. */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}
