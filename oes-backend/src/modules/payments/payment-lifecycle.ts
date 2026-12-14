import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { GatewayPayment } from '../../integrations/payments/payment-gateway.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { M } from '../../observability/metric-names.js';
import { getMetrics } from '../../observability/metrics.js';
import { activateStudentAfterFeePayment, todayInTimeZone } from '../auth/index.js';
import { EmailNotificationQueue } from '../email-notifications/index.js';

import { notifyRegistrationConfirmed } from './exam-fee-payments.js';
import { toMinor } from './money.js';
import type { PaymentEventSource, PaymentRowStatus } from './payments.tables.js';
import { formatReceiptNumber, isPaid, OPEN_STATUSES } from './pricing.js';
import { receiptAmount } from './student-payments.receipt.js';
import { type PaymentRow, StudentPaymentsRepository } from './student-payments.repository.js';

/**
 * The payment state transitions (SUCCESS and FAILED), shared by verify, the status re-check, the
 * webhook and (via relative import) admin reconciliation. Each runs in ONE transaction with the
 * payment row locked `FOR UPDATE`, and is idempotent: applying the same outcome twice changes
 * nothing the second time. The gateway is the source of truth; callers pass what it reported.
 */
export interface PaymentLifecycleDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly logger: Logger;
  /** Organization time zone: decides the receipt-number year. */
  readonly timeZone: string;
  readonly clock?: () => Date;
}

export interface TransitionOptions {
  readonly source: PaymentEventSource;
  readonly actorUserId?: string | null;
  /** Gateway webhook event id, stored with the transaction for de-duplication. */
  readonly eventId?: string | null;
}

export type TransitionKind =
  'applied' | 'unchanged' | 'amount_mismatch' | 'duplicate_capture' | 'not_found';

export interface TransitionResult {
  readonly kind: TransitionKind;
  readonly paymentStatus: PaymentRowStatus | null;
  /** The student's account status after the transition (SUCCESS only; else null). */
  readonly accountStatus: string | null;
}

const NOT_FOUND: TransitionResult = { kind: 'not_found', paymentStatus: null, accountStatus: null };

export class PaymentLifecycle {
  constructor(private readonly deps: PaymentLifecycleDeps) {}

  private now(): Date {
    return (this.deps.clock ?? (() => new Date()))();
  }

  /**
   * SUCCESS: the gateway captured `charge` for the payment. Sets SUCCEEDED, paid_at, the gateway
   * payment id and a receipt number; records the CHARGE transaction, the event, the coupon
   * redemption; activates a PENDING_PAYMENT account and confirms registrations waiting for the
   * fee. An exam fee (a re-attempt registration, docs/reattempt-api.md decision 7) confirms its
   * own registration in the same transaction, once. After commit: audit and the receipt email
   * (best effort).
   *
   * Accepted from any unpaid state (a FAILED or CANCELLED attempt can still be captured: money
   * was taken). A capture whose amount or currency differs is not applied. A second capture when
   * another registration fee is already paid is recorded as a transaction (for refund) only.
   */
  async succeed(
    paymentId: string,
    charge: GatewayPayment,
    options: TransitionOptions,
  ): Promise<TransitionResult> {
    const now = this.now();
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new StudentPaymentsRepository(trx);
      const payment = await repository.lockPayment(paymentId);
      if (!payment) return { result: NOT_FOUND, payment: undefined };
      if (isPaid(payment.status) || payment.status === 'REFUNDED') {
        const account = await repository.accountStatus(payment.student_id);
        return {
          result: {
            kind: 'unchanged',
            paymentStatus: payment.status,
            accountStatus: account?.status ?? null,
          } satisfies TransitionResult,
          payment,
        };
      }
      const unchanged = (kind: TransitionKind): TransitionResult => ({
        kind,
        paymentStatus: payment.status,
        accountStatus: null,
      });
      if (
        toMinor(payment.amount) !== BigInt(charge.amountMinor) ||
        payment.currency !== charge.currency.toUpperCase()
      ) {
        return { result: unchanged('amount_mismatch'), payment };
      }

      const transaction = {
        payment_id: payment.id,
        type: 'CHARGE' as const,
        status: 'SUCCEEDED' as const,
        amount: payment.amount,
        currency: payment.currency,
        provider: payment.provider,
        provider_transaction_id: charge.paymentId,
        provider_event_id: options.eventId ?? null,
        provider_status: charge.providerStatus.slice(0, 50),
        method: charge.method?.slice(0, 30) ?? null,
        failure_code: null,
        failure_message: null,
        occurred_at: now,
      };

      if (
        payment.purpose === 'REGISTRATION_FEE' &&
        (await repository.paidRegistrationFee(payment.student_id, payment.id))
      ) {
        await repository.insertTransaction(transaction);
        await repository.insertEvent({
          paymentId: payment.id,
          status: payment.status,
          source: options.source,
          actorUserId: options.actorUserId ?? null,
          note: `Duplicate capture ${charge.paymentId}: the registration fee is already paid; refund required.`,
        });
        return { result: unchanged('duplicate_capture'), payment };
      }

      const year = todayInTimeZone(now, this.deps.timeZone).slice(0, 4);
      const receiptNumber = formatReceiptNumber(year, await repository.nextReceiptSequence());
      await repository.updatePayment(payment.id, {
        status: 'SUCCEEDED',
        paid_at: now,
        provider_payment_id: charge.paymentId,
        receipt_number: receiptNumber,
        failure_code: null,
        failure_message: null,
      });
      await repository.insertTransaction(transaction);
      await repository.insertEvent({
        paymentId: payment.id,
        status: 'SUCCEEDED',
        source: options.source,
        actorUserId: options.actorUserId ?? null,
        note: `Captured ${charge.paymentId}${charge.method ? ` (${charge.method})` : ''}`,
      });
      if (payment.coupon_id) {
        await repository.redeemCoupon({
          couponId: payment.coupon_id,
          paymentId: payment.id,
          studentId: payment.student_id,
          discountAmount: payment.discount_amount,
        });
      }
      let accountStatus: string | null = null;
      let confirmedRegistrations = 0;
      let confirmedExamRegistration:
        NonNullable<Awaited<ReturnType<typeof repository.confirmExamFeeRegistration>>> | undefined;
      if (payment.purpose === 'EXAM_FEE' && payment.exam_registration_id) {
        confirmedExamRegistration = await repository.confirmExamFeeRegistration(
          payment.exam_registration_id,
          now,
        );
        if (confirmedExamRegistration?.registration_type === 'REATTEMPT') {
          const registration = await repository.findExamRegistration(confirmedExamRegistration.id);
          if (registration) {
            await notifyRegistrationConfirmed(trx, {
              organizationId: registration.organization_id,
              studentId: registration.student_id,
              examId: registration.exam_id,
              examTitle: registration.exam_title,
            });
          }
        }
      }
      if (payment.purpose === 'REGISTRATION_FEE') {
        accountStatus = await activateStudentAfterFeePayment(trx, payment.student_id);
        confirmedRegistrations = await repository.confirmPendingRegistrations(
          payment.student_id,
          now,
        );
      }
      return {
        result: {
          kind: 'applied',
          paymentStatus: 'SUCCEEDED',
          accountStatus,
        } satisfies TransitionResult,
        payment,
        receiptNumber,
        confirmedRegistrations,
        confirmedExamRegistration,
      };
    });

    const { payment, result } = outcome;
    if (!payment) return result;
    const tenant = { organizationId: payment.organization_id, schoolId: payment.school_id };
    const actor = options.actorUserId
      ? { type: 'user' as const, id: options.actorUserId }
      : { type: 'integration' as const, id: null };
    if (result.kind === 'applied') {
      getMetrics().increment(M.paymentSuccess, { purpose: payment.purpose });
      await this.deps.audit.record({
        action: 'payments.payment.succeeded',
        outcome: 'success',
        resource: { type: 'payment', id: payment.id },
        actor,
        tenant,
        metadata: {
          source: options.source,
          gatewayPaymentId: charge.paymentId,
          receiptNumber: 'receiptNumber' in outcome ? outcome.receiptNumber : null,
          confirmedRegistrations:
            'confirmedRegistrations' in outcome ? outcome.confirmedRegistrations : 0,
        },
      });
      const examRegistration =
        'confirmedExamRegistration' in outcome ? outcome.confirmedExamRegistration : undefined;
      if (examRegistration?.registration_type === 'REATTEMPT') {
        await this.deps.audit.record({
          action: 'reattempt.registration.confirmed',
          outcome: 'success',
          resource: { type: 'exam-registration', id: examRegistration.id },
          actor,
          tenant,
          metadata: {
            examId: examRegistration.exam_id,
            attemptNumber: examRegistration.attempt_number,
            paymentId: payment.id,
            source: options.source,
          },
        });
      }
      await this.sendReceiptEmail(payment.student_id, payment.id);
    } else if (result.kind === 'amount_mismatch' || result.kind === 'duplicate_capture') {
      this.deps.logger.error(
        {
          paymentId: payment.id,
          gatewayPaymentId: charge.paymentId,
          kind: result.kind,
          operation: 'payment.capture.rejected',
          errorCode: result.kind.toUpperCase(),
        },
        'gateway capture not applied to the payment',
      );
      await this.deps.audit.record({
        action:
          result.kind === 'amount_mismatch'
            ? 'payments.payment.amount-mismatched'
            : 'payments.payment.duplicate-captured',
        outcome: 'failure',
        resource: { type: 'payment', id: payment.id },
        actor,
        tenant,
        metadata: {
          source: options.source,
          gatewayPaymentId: charge.paymentId,
          gatewayAmountMinor: charge.amountMinor,
          gatewayCurrency: charge.currency,
        },
      });
    }
    return result;
  }

  /**
   * FAILED: the gateway reported the payment failed. Only an open attempt (CREATED / PENDING)
   * changes; a later capture of the same order can still make it SUCCEEDED.
   */
  async fail(
    paymentId: string,
    charge: GatewayPayment | null,
    options: TransitionOptions & { readonly code?: string; readonly message?: string },
  ): Promise<TransitionResult> {
    const now = this.now();
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new StudentPaymentsRepository(trx);
      const payment = await repository.lockPayment(paymentId);
      if (!payment) return { result: NOT_FOUND, payment: undefined };
      if (!OPEN_STATUSES.includes(payment.status)) {
        return {
          result: {
            kind: 'unchanged',
            paymentStatus: payment.status,
            accountStatus: null,
          } satisfies TransitionResult,
          payment,
        };
      }
      const code = (charge?.errorCode ?? options.code ?? 'PAYMENT_FAILED').slice(0, 100);
      const message = (
        charge?.errorDescription ??
        options.message ??
        'The payment was not completed.'
      ).slice(0, 500);
      await repository.updatePayment(payment.id, {
        status: 'FAILED',
        failure_code: code,
        failure_message: message,
      });
      if (charge) {
        await repository.insertTransaction({
          payment_id: payment.id,
          type: 'CHARGE',
          status: 'FAILED',
          amount: payment.amount,
          currency: payment.currency,
          provider: payment.provider,
          provider_transaction_id: charge.paymentId,
          provider_event_id: options.eventId ?? null,
          provider_status: charge.providerStatus.slice(0, 50),
          method: charge.method?.slice(0, 30) ?? null,
          failure_code: code,
          failure_message: message,
          occurred_at: now,
        });
      }
      await repository.insertEvent({
        paymentId: payment.id,
        status: 'FAILED',
        source: options.source,
        actorUserId: options.actorUserId ?? null,
        note: message,
      });
      return {
        result: {
          kind: 'applied',
          paymentStatus: 'FAILED',
          accountStatus: null,
        } satisfies TransitionResult,
        payment,
      };
    });
    const { payment, result } = outcome;
    if (payment && result.kind === 'applied') {
      getMetrics().increment(M.paymentFailure, { purpose: payment.purpose });
      await this.deps.audit.record({
        action: 'payments.payment.failed',
        outcome: 'success',
        resource: { type: 'payment', id: payment.id },
        actor: options.actorUserId
          ? { type: 'user', id: options.actorUserId }
          : { type: 'integration', id: null },
        tenant: { organizationId: payment.organization_id, schoolId: payment.school_id },
        metadata: { source: options.source, gatewayPaymentId: charge?.paymentId ?? null },
      });
      if (payment.purpose === 'EXAM_FEE' && payment.exam_registration_id) {
        // The registration stays PENDING_PAYMENT (the API reads it as PAYMENT_FAILED).
        const registration = await new StudentPaymentsRepository(this.deps.db).findExamRegistration(
          payment.exam_registration_id,
        );
        if (registration?.registration_type === 'REATTEMPT') {
          await this.deps.audit.record({
            action: 'reattempt.registration.payment-failed',
            outcome: 'failure',
            resource: { type: 'exam-registration', id: registration.id },
            tenant: { organizationId: payment.organization_id, schoolId: payment.school_id },
            metadata: { examId: registration.exam_id, paymentId: payment.id },
          });
        }
      }
    }
    return result;
  }

  /**
   * Applies what the gateway knows about an order's payments: a capture wins; when every attempt
   * failed the payment fails; otherwise (none yet, authorized, created) nothing changes.
   */
  async syncFromGateway(
    payment: Pick<PaymentRow, 'id' | 'status'>,
    gatewayPayments: readonly GatewayPayment[],
    options: TransitionOptions,
  ): Promise<TransitionResult | null> {
    const captured = gatewayPayments.find((candidate) => candidate.status === 'captured');
    if (captured) return this.succeed(payment.id, captured, options);
    if (
      gatewayPayments.length > 0 &&
      OPEN_STATUSES.includes(payment.status) &&
      gatewayPayments.every((candidate) => candidate.status === 'failed')
    ) {
      const latest = [...gatewayPayments].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      )[0];
      return this.fail(payment.id, latest ?? null, options);
    }
    return null;
  }

  /**
   * Queues the receipt email (template event PAYMENT_SUCCESS) through the email-notifications
   * module. Best effort: a failure is logged and never undoes the payment. `to` overrides the
   * recipient (resend); `idempotencyKey` defaults to one email per payment.
   */
  async sendReceiptEmail(
    studentId: string,
    paymentId: string,
    options: { readonly to?: string; readonly idempotencyKey?: string } = {},
  ): Promise<'queued' | 'not_ready' | 'no_template' | 'failed'> {
    try {
      const repository = new StudentPaymentsRepository(this.deps.db);
      const receipt = await repository.findReceipt(studentId, paymentId);
      if (!receipt?.receipt_number || !isPaid(receipt.status)) return 'not_ready';
      const result = await new EmailNotificationQueue().enqueue(this.deps.db, {
        organizationId: receipt.organization_id,
        eventType: 'PAYMENT_SUCCESS',
        recipient: {
          userId: studentId,
          email: options.to ?? receipt.email,
          name: receipt.full_name,
        },
        data: {
          studentName: receipt.full_name,
          paymentAmount: receiptAmount(receipt.amount, receipt.currency),
          transactionId: receipt.receipt_number,
          schoolName: receipt.school_name,
        },
        reference: { module: 'payments', id: paymentId },
        idempotencyKey: options.idempotencyKey ?? `payment-receipt:${paymentId}`,
        now: this.now(),
      });
      if (!result.queued) {
        this.deps.logger.warn(
          { paymentId, reason: result.reason },
          'payment receipt email not queued',
        );
        return 'no_template';
      }
      await repository.markReceiptEmailed(paymentId, this.now());
      return 'queued';
    } catch (error) {
      this.deps.logger.error(
        {
          err: error,
          paymentId,
          operation: 'payment.receipt.email',
          errorCode: 'RECEIPT_EMAIL_FAILED',
        },
        'payment receipt email failed',
      );
      return 'failed';
    }
  }
}
