import type { GatewayPayment } from '../../integrations/payments/payment-gateway.js';

import { adminPaymentStatus, PAID_STATUSES } from './admin-payments.rules.js';
import type { Minor } from './money.js';
import type { MismatchType, PaymentRowStatus, ReconciliationRunStatus } from './payments.tables.js';

/**
 * Pure reconciliation matcher (docs/admin-payments-api.md → Reconciliation). Compares our
 * payments with the gateway's for one period. No I/O: the job loads both sides and writes the
 * result.
 */

/** Runs are retried this many times (gateway or database errors) before they are FAILED. */
export const RECONCILIATION_MAX_ATTEMPTS = 3;
/** A run locked longer than this is considered abandoned by a crashed worker. */
export const RECONCILIATION_LOCK_TIMEOUT_MINUTES = 10;
/** Minimum time between two manual runs of an organization. */
export const MANUAL_RUN_COOLDOWN_SECONDS = 60;
/** Gateway payments fetched one by one when the period listing lacks them. */
export const MAX_DIRECT_FETCHES = 200;

/** Gateway states meaning money was received. */
const CAPTURED: ReadonlySet<string> = new Set(['captured', 'refunded']);

export interface InternalPayment {
  readonly id: string;
  readonly studentId: string;
  readonly purpose: 'REGISTRATION_FEE' | 'EXAM_FEE';
  readonly status: PaymentRowStatus;
  readonly amountMinor: Minor;
  readonly refundedMinor: Minor;
  readonly currency: string;
  readonly providerOrderId: string | null;
  readonly providerPaymentId: string | null;
  /** Created or paid within the run's period (other rows are loaded only to be matched). */
  readonly inPeriod: boolean;
}

export interface MismatchDraft {
  readonly type: MismatchType;
  readonly missingFrom: 'INTERNAL' | 'GATEWAY' | null;
  readonly paymentId: string | null;
  readonly internalReference: string | null;
  readonly gatewayReference: string | null;
  readonly internalAmountMinor: Minor | null;
  readonly gatewayAmountMinor: Minor | null;
  readonly currency: string | null;
  /** Admin-facing status (SUCCESS, PENDING, ...). */
  readonly internalStatus: string | null;
  readonly gatewayStatus: string | null;
  readonly reason: string;
}

export interface MatchResult {
  readonly processed: number;
  readonly matched: number;
  readonly mismatches: readonly MismatchDraft[];
  readonly missing: number;
  /** |gateway captured − internal collected| over the compared payments, in minor units. */
  readonly discrepancyMinor: Minor;
  readonly currency: string | null;
  readonly warnings: readonly string[];
}

function isPaid(status: PaymentRowStatus): boolean {
  return PAID_STATUSES.includes(status);
}

function abs(value: Minor): Minor {
  return value < 0n ? -value : value;
}

/**
 * Compares the two sides.
 *
 * - Gateway captured, no paid internal payment for it → MISSING_TRANSACTION (missingFrom INTERNAL).
 * - Internal paid in the period, no gateway payment at all → MISSING_TRANSACTION (GATEWAY).
 * - Internal paid, gateway payments exist but none captured → STATUS_MISMATCH.
 * - Both paid, refund state differs (gateway refunded amount ≠ ours) → STATUS_MISMATCH.
 * - Both paid, amount or currency differs → AMOUNT_MISMATCH.
 * - Two captured gateway payments for one order → DUPLICATE (each extra one).
 * - Two paid registration fees of one student (not fully refunded) → DUPLICATE (each extra one,
 *   reported when at least one of them is in the period).
 */
export function matchPayments(
  internal: readonly InternalPayment[],
  gateway: readonly GatewayPayment[],
): MatchResult {
  const mismatches: MismatchDraft[] = [];
  const warnings: string[] = [];
  const byPaymentId = new Map<string, InternalPayment>();
  const byOrderId = new Map<string, InternalPayment[]>();
  for (const row of internal) {
    if (row.providerPaymentId) byPaymentId.set(row.providerPaymentId, row);
    if (row.providerOrderId) {
      const list = byOrderId.get(row.providerOrderId) ?? [];
      list.push(row);
      byOrderId.set(row.providerOrderId, list);
    }
  }
  const ownerOf = (payment: GatewayPayment): InternalPayment | undefined => {
    const direct = byPaymentId.get(payment.paymentId);
    if (direct) return direct;
    const candidates = payment.orderId ? (byOrderId.get(payment.orderId) ?? []) : [];
    return candidates.find((row) => isPaid(row.status)) ?? candidates[0];
  };

  // Deduplicate the gateway list (a payment fetched directly may also be listed).
  const seen = new Set<string>();
  const gatewayPayments = gateway.filter((payment) => {
    if (seen.has(payment.paymentId)) return false;
    seen.add(payment.paymentId);
    return true;
  });

  const problemKeys = new Set<string>();
  const processedKeys = new Set<string>();
  let gatewayTotal = 0n;
  let internalTotal = 0n;
  const currencies = new Set<string>();
  const capturedByOrder = new Map<string, GatewayPayment[]>();
  const capturedFor = new Set<string>(); // internal ids with a captured gateway payment
  const anyGatewayFor = new Map<string, GatewayPayment>(); // internal id → some gateway payment

  for (const payment of gatewayPayments) {
    const owner = ownerOf(payment);
    if (owner) anyGatewayFor.set(owner.id, anyGatewayFor.get(owner.id) ?? payment);
    if (!CAPTURED.has(payment.status)) continue;

    const key = owner ? `internal:${owner.id}` : `gateway:${payment.paymentId}`;
    processedKeys.add(key);
    currencies.add(payment.currency);
    if (payment.orderId) {
      const list = capturedByOrder.get(payment.orderId) ?? [];
      list.push(payment);
      capturedByOrder.set(payment.orderId, list);
      // The extra captured payments of an order are reported as duplicates below.
      if (list.length > 1) continue;
    }
    gatewayTotal += BigInt(payment.amountMinor);

    const gatewayAmount = BigInt(payment.amountMinor);
    if (!owner || !isPaid(owner.status)) {
      problemKeys.add(key);
      mismatches.push({
        type: 'MISSING_TRANSACTION',
        missingFrom: 'INTERNAL',
        paymentId: owner?.id ?? null,
        internalReference: owner?.id ?? null,
        gatewayReference: payment.paymentId,
        internalAmountMinor: owner ? owner.amountMinor : null,
        gatewayAmountMinor: gatewayAmount,
        currency: payment.currency,
        internalStatus: owner ? adminPaymentStatus(owner.status) : null,
        gatewayStatus: payment.providerStatus,
        reason: owner
          ? 'The gateway captured this payment but it is not recorded as successful'
          : 'The gateway captured a payment that has no matching payment record',
      });
      continue;
    }

    capturedFor.add(owner.id);
    internalTotal += owner.amountMinor;
    if (gatewayAmount !== owner.amountMinor || payment.currency !== owner.currency) {
      problemKeys.add(key);
      mismatches.push({
        type: 'AMOUNT_MISMATCH',
        missingFrom: null,
        paymentId: owner.id,
        internalReference: owner.id,
        gatewayReference: payment.paymentId,
        internalAmountMinor: owner.amountMinor,
        gatewayAmountMinor: gatewayAmount,
        currency: owner.currency,
        internalStatus: adminPaymentStatus(owner.status),
        gatewayStatus: payment.providerStatus,
        reason:
          payment.currency === owner.currency
            ? 'The gateway captured a different amount'
            : `The gateway captured the payment in ${payment.currency}`,
      });
    }
    const gatewayRefunded = BigInt(payment.amountRefundedMinor);
    const fullyRefundedAtGateway = payment.status === 'refunded';
    if (
      gatewayRefunded !== owner.refundedMinor ||
      fullyRefundedAtGateway !== (owner.status === 'REFUNDED')
    ) {
      problemKeys.add(key);
      mismatches.push({
        type: 'STATUS_MISMATCH',
        missingFrom: null,
        paymentId: owner.id,
        internalReference: owner.id,
        gatewayReference: payment.paymentId,
        internalAmountMinor: owner.refundedMinor,
        gatewayAmountMinor: gatewayRefunded,
        currency: owner.currency,
        internalStatus: adminPaymentStatus(owner.status),
        gatewayStatus: payment.providerStatus,
        reason: 'The refunded amount differs between the gateway and our records',
      });
    }
  }

  for (const [orderId, captured] of capturedByOrder) {
    if (captured.length < 2) continue;
    const owner = ownerOf(captured[0] as GatewayPayment);
    for (const extra of captured.slice(1)) {
      problemKeys.add(owner ? `internal:${owner.id}` : `gateway:${extra.paymentId}`);
      gatewayTotal += BigInt(extra.amountMinor);
      mismatches.push({
        type: 'DUPLICATE',
        missingFrom: null,
        paymentId: owner?.id ?? null,
        internalReference: owner?.id ?? null,
        gatewayReference: extra.paymentId,
        internalAmountMinor: owner ? owner.amountMinor : null,
        gatewayAmountMinor: BigInt(extra.amountMinor),
        currency: extra.currency,
        internalStatus: owner ? adminPaymentStatus(owner.status) : null,
        gatewayStatus: extra.providerStatus,
        reason: `The gateway captured more than one payment for order ${orderId}`,
      });
    }
  }

  for (const row of internal) {
    if (!row.inPeriod || !isPaid(row.status) || capturedFor.has(row.id)) continue;
    const key = `internal:${row.id}`;
    if (problemKeys.has(key)) continue;
    processedKeys.add(key);
    problemKeys.add(key);
    currencies.add(row.currency);
    internalTotal += row.amountMinor;
    const seenAtGateway = anyGatewayFor.get(row.id);
    mismatches.push(
      seenAtGateway
        ? {
            type: 'STATUS_MISMATCH',
            missingFrom: null,
            paymentId: row.id,
            internalReference: row.id,
            gatewayReference: seenAtGateway.paymentId,
            internalAmountMinor: row.amountMinor,
            gatewayAmountMinor: BigInt(seenAtGateway.amountMinor),
            currency: row.currency,
            internalStatus: adminPaymentStatus(row.status),
            gatewayStatus: seenAtGateway.providerStatus,
            reason: 'Recorded as successful but the gateway has not captured it',
          }
        : {
            type: 'MISSING_TRANSACTION',
            missingFrom: 'GATEWAY',
            paymentId: row.id,
            internalReference: row.id,
            gatewayReference: row.providerPaymentId ?? row.providerOrderId,
            internalAmountMinor: row.amountMinor,
            gatewayAmountMinor: null,
            currency: row.currency,
            internalStatus: adminPaymentStatus(row.status),
            gatewayStatus: null,
            reason: 'Recorded as successful but the gateway has no such payment',
          },
    );
  }

  // Two kept registration fees of one student.
  const feesByStudent = new Map<string, InternalPayment[]>();
  for (const row of internal) {
    if (row.purpose !== 'REGISTRATION_FEE') continue;
    if (row.status !== 'SUCCEEDED' && row.status !== 'PARTIALLY_REFUNDED') continue;
    const list = feesByStudent.get(row.studentId) ?? [];
    list.push(row);
    feesByStudent.set(row.studentId, list);
  }
  for (const fees of feesByStudent.values()) {
    if (fees.length < 2 || !fees.some((fee) => fee.inPeriod)) continue;
    const [first, ...extras] = fees;
    for (const extra of extras) {
      const key = `internal:${extra.id}`;
      processedKeys.add(key);
      problemKeys.add(key);
      mismatches.push({
        type: 'DUPLICATE',
        missingFrom: null,
        paymentId: extra.id,
        internalReference: extra.id,
        gatewayReference: extra.providerPaymentId,
        internalAmountMinor: extra.amountMinor,
        gatewayAmountMinor: null,
        currency: extra.currency,
        internalStatus: adminPaymentStatus(extra.status),
        gatewayStatus: null,
        reason: `The student already paid the registration fee (payment ${first?.id ?? ''})`,
      });
    }
  }

  if (currencies.size > 1) {
    warnings.push(
      `Payments in several currencies (${[...currencies].sort().join(', ')}); the discrepancy adds them up as they are`,
    );
  }
  const processed = processedKeys.size;
  return {
    processed,
    matched: Math.max(0, processed - problemKeys.size),
    mismatches,
    missing: mismatches.filter((item) => item.type === 'MISSING_TRANSACTION').length,
    discrepancyMinor: abs(gatewayTotal - internalTotal),
    currency: [...currencies].sort()[0] ?? null,
    warnings,
  };
}

/** Final run status: SUCCESS when everything matched without errors, FAILED when nothing ran. */
export function runOutcome(mismatchCount: number, errorCount: number): ReconciliationRunStatus {
  return mismatchCount === 0 && errorCount === 0 ? 'SUCCESS' : 'PARTIAL';
}

/** The day before `today` (YYYY-MM-DD). */
export function previousDay(today: string): string {
  const date = new Date(`${today}T00:00:00Z`);
  return new Date(date.getTime() - 86_400_000).toISOString().slice(0, 10);
}

/** Idempotency key of the scheduled run created on `today` (organization time zone). */
export function scheduledRunKey(today: string): string {
  return `scheduled-${today}`;
}
