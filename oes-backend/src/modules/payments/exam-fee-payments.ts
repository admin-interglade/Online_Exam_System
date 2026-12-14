import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError } from '../../common/errors/app-error.js';
import type { Database } from '../../database/schema.js';
import type { DbExecutor } from '../../database/transaction.js';
import { withTransaction } from '../../database/transaction.js';
import { isProviderError } from '../../integrations/errors.js';
import type { PaymentGateway } from '../../integrations/payments/payment-gateway.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { NotificationPublisher } from '../student-notifications/index.js';

import { toApiAmount, toGatewayAmount, toMinor } from './money.js';
import { isPaid, OPEN_STATUSES } from './pricing.js';
import { type PaymentRow, StudentPaymentsRepository } from './student-payments.repository.js';
import type { PaymentOrderDto } from './student-payments.schemas.js';

/**
 * Exam-fee payments for a registration (purpose EXAM_FEE, linked to `exam_registrations`): used
 * by the re-attempt module to charge a re-attempt fee through the same gateway, verify endpoint
 * and webhook as the registration fee. The amount always comes from the caller's rule (never the
 * browser). A successful payment confirms the registration inside `PaymentLifecycle.succeed`.
 */
export interface ExamFeePaymentsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly gateway: PaymentGateway;
}

export interface ExamFeeRequest {
  readonly organizationId: string;
  readonly schoolId: string | null;
  readonly studentId: string;
  readonly registrationId: string;
  /** Major units with two decimals, e.g. `"250.00"`. */
  readonly amount: string;
  readonly currency: string;
}

export interface ExamFeeAttempt {
  readonly payment: PaymentRow;
  readonly created: boolean;
}

export class ExamFeePayments {
  constructor(private readonly deps: ExamFeePaymentsDeps) {}

  /**
   * The registration's open payment, or a new one when there is none or the last one failed
   * (a retry points at the failed one). A paid registration is a 409 `REGISTRATION_NOT_PAYABLE`.
   * Runs inside the caller's transaction, under the caller's lock.
   */
  async openPayment(trx: DbExecutor, request: ExamFeeRequest): Promise<ExamFeeAttempt> {
    const repository = new StudentPaymentsRepository(trx);
    const latest = await repository.latestExamFeePayment(request.registrationId);
    if (latest && isPaid(latest.status)) throw new AppError('REGISTRATION_NOT_PAYABLE');
    if (latest && OPEN_STATUSES.includes(latest.status)) return { payment: latest, created: false };
    const sequence = (await repository.countExamFeePayments(request.registrationId)) + 1;
    const payment = await repository.insertPayment({
      organization_id: request.organizationId,
      school_id: request.schoolId,
      student_id: request.studentId,
      purpose: 'EXAM_FEE',
      exam_registration_id: request.registrationId,
      amount: request.amount,
      currency: request.currency,
      status: 'CREATED',
      provider: this.deps.gateway.provider,
      provider_order_id: null,
      idempotency_key: `exam-fee:${request.registrationId}:${String(sequence)}`,
      paid_at: null,
      failure_code: null,
      base_amount: request.amount,
      discount_amount: '0',
      tax_amount: null,
      fee_configuration_id: null,
      exam_cycle_id: null,
      coupon_id: null,
      provider_payment_id: null,
      failure_message: null,
      retry_of_payment_id: latest?.id ?? null,
      receipt_number: null,
      receipt_emailed_at: null,
    });
    await repository.insertEvent({
      paymentId: payment.id,
      status: 'CREATED',
      source: 'STUDENT',
      actorUserId: request.studentId,
      note: latest ? `retry of ${latest.id}` : null,
    });
    return { payment, created: true };
  }

  /**
   * Creates the gateway order of a payment that has none (after commit, never inside a
   * transaction; a failed call leaves the payment CREATED and a retry completes it) and returns
   * what the checkout needs.
   */
  async ensureOrder(studentId: string, paymentId: string): Promise<PaymentOrderDto> {
    const repository = new StudentPaymentsRepository(this.deps.db);
    const found = await repository.findOwnPayment(studentId, paymentId);
    if (!found) throw AppError.notFound('payment');
    let payment = found;
    if (!payment.provider_order_id) {
      let order;
      try {
        order = await this.deps.gateway.createOrder({
          receipt: payment.id,
          amountMinor: toGatewayAmount(toMinor(payment.amount)),
          currency: payment.currency,
          // Our payment id: a retried call never opens a second order for one payment.
          idempotencyKey: payment.id,
          notes: { paymentId: payment.id, purpose: payment.purpose },
        });
      } catch (error) {
        if (isProviderError(error)) {
          throw new AppError('UPSTREAM_ERROR', {
            message: 'The payment gateway is not responding. Please try again.',
            cause: error,
          });
        }
        throw error;
      }
      payment = await withTransaction(this.deps.db, async (trx) => {
        const inner = new StudentPaymentsRepository(trx);
        const locked = await inner.lockPayment(paymentId);
        if (!locked) throw AppError.notFound('payment');
        if (locked.provider_order_id) return locked;
        await inner.updatePayment(locked.id, {
          provider_order_id: order.orderId,
          status: locked.status === 'CREATED' ? 'PENDING' : locked.status,
        });
        await inner.insertEvent({
          paymentId: locked.id,
          status: 'PENDING',
          source: 'GATEWAY',
          note: `order ${order.orderId}`,
        });
        return { ...locked, provider_order_id: order.orderId };
      });
    }
    const orderId = payment.provider_order_id ?? '';
    return {
      paymentId: payment.id,
      orderId,
      gatewayOrderId: orderId,
      amount: toApiAmount(toMinor(payment.amount)),
      currency: payment.currency,
      gatewayKey: this.deps.gateway.checkoutKey,
      checkoutRequired: true,
    };
  }
}

/**
 * The in-app notice of a confirmed re-attempt registration. Called when the registration becomes
 * CONFIRMED (free registration, or the payment hook), which happens once per registration, so it
 * is never repeated. Inside the caller's transaction.
 */
export async function notifyRegistrationConfirmed(
  db: DbExecutor,
  registration: {
    readonly organizationId: string;
    readonly studentId: string;
    readonly examId: string;
    readonly examTitle: string;
  },
): Promise<void> {
  await new NotificationPublisher(db).notify({
    organizationId: registration.organizationId,
    userId: registration.studentId,
    category: 'EXAM_SCHEDULE',
    title: "You're registered for your next attempt",
    message: `You're registered for ${registration.examTitle}. Keep practising: you are getting closer with every attempt.`,
    link: `/app/student/exams/${registration.examId}`,
  });
}
