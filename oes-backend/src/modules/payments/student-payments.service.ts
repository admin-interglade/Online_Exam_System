import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { HEADERS } from '../../common/constants/headers.js';
import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { maskEmail } from '../../common/security/redaction.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import { isProviderError } from '../../integrations/errors.js';
import {
  isPaymentWebhookPayload,
  type PaymentGateway,
} from '../../integrations/payments/payment-gateway.js';
import type { IdempotencyStore } from '../../integrations/webhooks/idempotency.js';
import type { VerifiedWebhookEvent } from '../../integrations/webhooks/webhook.types.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { M } from '../../observability/metric-names.js';
import { getMetrics } from '../../observability/metrics.js';
import { todayInTimeZone } from '../auth/index.js';
import { REGISTRATION_FEE_SETTING } from '../system-settings/index.js';

import { type Minor, toApiAmount, toDecimalString, toGatewayAmount, toMinor } from './money.js';
import { PaymentLifecycle } from './payment-lifecycle.js';
import {
  attemptStatus,
  checkCoupon,
  type CouponRule,
  feeStatus,
  historyStatus,
  isPaid,
  isRetryable,
  normalizeCouponCode,
  OPEN_STATUSES,
  quote,
} from './pricing.js';
import { type ReceiptFile, renderReceiptPdf } from './student-payments.receipt.js';
import { type PaymentRow, StudentPaymentsRepository } from './student-payments.repository.js';
import type {
  CouponQuoteDto,
  CreateOrderBody,
  HistoryDto,
  HistoryQuery,
  PaymentOrderDto,
  PaymentStatusDto,
  RegistrationFeeDto,
  ValidateCouponBody,
  VerificationDto,
  VerifyBody,
} from './student-payments.schemas.js';

export interface StudentPaymentsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly gateway: PaymentGateway;
  /** Absorbs concurrent deliveries of one webhook event (the database check is the durable one). */
  readonly idempotency?: IdempotencyStore;
  readonly settings: TenantSettingsProvider;
  /** Organization time zone: "today" for fee periods and coupon validity, receipt dates. */
  readonly timeZone: string;
  readonly clock?: () => Date;
}

/** The fee a student owes now. */
export interface ResolvedFee {
  readonly baseMinor: Minor;
  readonly currency: string;
  readonly feeConfigurationId: string | null;
  readonly examCycleId: string | null;
}

/** The status endpoint re-checks the gateway for an open payment at most this often. */
export const GATEWAY_RECHECK_INTERVAL_MS = 10_000;
/** Minimum gap between two receipt emails of one payment. */
export const RECEIPT_RESEND_COOLDOWN_SECONDS = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The registration fee a student owes on `today` (organization time zone): the ACTIVE fee
 * configuration of the student's category whose period contains today (latest `effective_from`
 * wins), else the organization's `payments.registration-fee` setting (the amount the public site
 * shows), else `null`. Exported for the student dashboard.
 */
export async function resolveRegistrationFee(
  db: DbExecutor,
  settings: TenantSettingsProvider,
  student: { organization_id: string; school_id: string | null; category_id: string | null },
  today: string,
): Promise<ResolvedFee | null> {
  if (student.category_id) {
    const config = await new StudentPaymentsRepository(db).findFeeConfiguration(
      student.organization_id,
      student.category_id,
      today,
    );
    if (config) {
      return {
        baseMinor: toMinor(config.registration_fee),
        currency: config.currency,
        feeConfigurationId: config.id,
        examCycleId: config.exam_cycle_id,
      };
    }
  }
  const setting = await settings.get(
    { organizationId: student.organization_id, schoolId: student.school_id },
    REGISTRATION_FEE_SETTING.key,
    REGISTRATION_FEE_SETTING.schema,
  );
  if (!setting || setting.amount <= 0) return null;
  return {
    baseMinor: toMinor(setting.amount),
    currency: setting.currency,
    feeConfigurationId: null,
    examCycleId: null,
  };
}

type StudentRow = NonNullable<Awaited<ReturnType<StudentPaymentsRepository['findStudent']>>>;

/**
 * Student registration-fee payment, history and receipts. The student is always the session's
 * user: no request parameter chooses whose payment is read or paid, and another student's
 * payment id is a 404. The browser never sends an amount; the gateway decides what was paid.
 */
export class StudentPaymentsService {
  readonly lifecycle: PaymentLifecycle;
  private readonly lastGatewayCheck = new Map<string, number>();

  constructor(private readonly deps: StudentPaymentsDeps) {
    this.lifecycle = new PaymentLifecycle(deps);
  }

  private now(): Date {
    return (this.deps.clock ?? (() => new Date()))();
  }

  private repository(db: DbExecutor = this.deps.db) {
    return new StudentPaymentsRepository(db);
  }

  private async student(principal: Principal): Promise<StudentRow> {
    const student = await this.repository().findStudent(principal.userId);
    // A STUDENT-role account without a profile is inconsistent data: no payments.
    if (!student) throw AppError.forbidden(undefined, 'student-profile-missing');
    return student;
  }

  private today(): string {
    return todayInTimeZone(this.now(), this.deps.timeZone);
  }

  private async fee(student: StudentRow, db: DbExecutor = this.deps.db): Promise<ResolvedFee> {
    const fee = await resolveRegistrationFee(db, this.deps.settings, student, this.today());
    if (!fee) throw new AppError('FEE_NOT_CONFIGURED');
    return fee;
  }

  /** Loads and checks a coupon; throws the coupon error codes. */
  private async coupon(
    repository: StudentPaymentsRepository,
    student: StudentRow,
    code: string,
    fee: ResolvedFee,
  ): Promise<CouponRule> {
    const coupon = await repository.findCoupon(student.organization_id, normalizeCouponCode(code));
    const check = checkCoupon(coupon, {
      organizationId: student.organization_id,
      schoolId: student.school_id,
      today: this.today(),
      currency: fee.currency,
    });
    if (!check.ok || !coupon) throw new AppError(check.ok ? 'COUPON_NOT_FOUND' : check.code);
    return coupon;
  }

  // --- GET /student/registration-fee -------------------------------------------------------

  async registrationFee(principal: Principal): Promise<RegistrationFeeDto> {
    const student = await this.student(principal);
    const fee = await this.fee(student);
    const repository = this.repository();
    const { latest, paid } = await repository.latestRegistrationFee(student.user_id);
    const open = !paid && latest && OPEN_STATUSES.includes(latest.status) ? latest : undefined;
    return {
      baseAmount: toApiAmount(fee.baseMinor),
      discountAmount: 0,
      totalAmount: toApiAmount(fee.baseMinor),
      currency: fee.currency,
      paymentStatus: feeStatus(paid !== undefined, latest?.status),
      paymentId: latest?.id ?? null,
      examCycleId: fee.examCycleId,
      openOrder: open
        ? {
            paymentId: open.id,
            idempotencyKey: open.idempotency_key,
            couponCode: open.coupon_id ? await repository.couponCode(open.coupon_id) : null,
            amount: toApiAmount(toMinor(open.amount)),
            currency: open.currency,
            gatewayOrderCreated: open.provider_order_id !== null,
            createdAt: open.created_at.toISOString(),
          }
        : null,
    };
  }

  // --- POST /student/registration-fee/validate-coupon --------------------------------------

  async validateCoupon(principal: Principal, body: ValidateCouponBody): Promise<CouponQuoteDto> {
    const student = await this.student(principal);
    const fee = await this.fee(student);
    const coupon = await this.coupon(this.repository(), student, body.couponCode, fee);
    const price = quote(fee.baseMinor, coupon);
    return {
      couponCode: normalizeCouponCode(body.couponCode),
      discountType: coupon.discountType,
      baseAmount: toApiAmount(price.baseMinor),
      discountAmount: toApiAmount(price.discountMinor),
      totalAmount: toApiAmount(price.totalMinor),
      currency: fee.currency,
    };
  }

  // --- POST /student/registration-fee/create-order -----------------------------------------

  /**
   * Creates (or, for a repeated Idempotency-Key, returns) the payment and its gateway order.
   * The student row is locked for the whole decision, so two concurrent requests cannot both
   * create a payment. The gateway is called after commit (never inside a transaction); a failed
   * gateway call leaves the payment CREATED, and retrying with the same key completes it.
   */
  async createOrder(
    principal: Principal,
    idempotencyKey: string,
    body: CreateOrderBody,
  ): Promise<PaymentOrderDto> {
    const student = await this.student(principal);
    const userId = student.user_id;
    const decided = await withTransaction(this.deps.db, async (trx) => {
      const repository = this.repository(trx);
      await repository.lockStudent(userId);
      const fee = await this.fee(student, trx);
      const existing = await repository.findByIdempotencyKey(userId, idempotencyKey);
      if (existing) {
        if (isPaid(existing.status)) throw new AppError('PAYMENT_ALREADY_COMPLETED');
        if (!OPEN_STATUSES.includes(existing.status)) {
          throw AppError.conflict('This payment attempt has ended. Start a new payment.');
        }
        const requestedCoupon = body.couponCode
          ? await repository.findCoupon(
              student.organization_id,
              normalizeCouponCode(body.couponCode),
            )
          : undefined;
        if ((requestedCoupon?.id ?? null) !== existing.coupon_id) {
          throw AppError.conflict(
            'This Idempotency-Key was used for a different request. Use a new key.',
          );
        }
        return { payment: existing, superseded: [] as string[], created: false };
      }
      if (await repository.paidRegistrationFee(userId)) {
        throw new AppError('PAYMENT_ALREADY_COMPLETED');
      }
      let retryOf: PaymentRow | undefined;
      if (body.retryPaymentId) {
        retryOf = await repository.findOwnPayment(userId, body.retryPaymentId);
        if (!retryOf || retryOf.purpose !== 'REGISTRATION_FEE') throw AppError.notFound('payment');
        if (!isRetryable(retryOf.status)) {
          throw AppError.conflict('Only a failed or abandoned payment can be retried.');
        }
      }
      const coupon = body.couponCode
        ? await this.coupon(repository, student, body.couponCode, fee)
        : null;
      const price = quote(fee.baseMinor, coupon);
      const payment = await repository.insertPayment({
        organization_id: student.organization_id,
        school_id: student.school_id,
        student_id: userId,
        purpose: 'REGISTRATION_FEE',
        exam_registration_id: null,
        amount: toDecimalString(price.totalMinor),
        currency: fee.currency,
        status: 'CREATED',
        provider: this.deps.gateway.provider,
        provider_order_id: null,
        idempotency_key: idempotencyKey,
        paid_at: null,
        failure_code: null,
        base_amount: toDecimalString(price.baseMinor),
        discount_amount: toDecimalString(price.discountMinor),
        tax_amount: null,
        fee_configuration_id: fee.feeConfigurationId,
        exam_cycle_id: fee.examCycleId,
        coupon_id: coupon?.id ?? null,
        provider_payment_id: null,
        failure_message: null,
        retry_of_payment_id: retryOf?.id ?? null,
        receipt_number: null,
        receipt_emailed_at: null,
      });
      const superseded = await repository.cancelOpenAttempts(userId, payment.id);
      for (const id of superseded) {
        await repository.insertEvent({
          paymentId: id,
          status: 'CANCELLED',
          source: 'SYSTEM',
          note: 'superseded by a new payment attempt',
        });
      }
      await repository.insertEvent({
        paymentId: payment.id,
        status: 'CREATED',
        source: 'STUDENT',
        actorUserId: userId,
        note: retryOf ? `retry of ${retryOf.id}` : null,
      });
      return { payment, superseded, created: true };
    });

    let payment = decided.payment;
    if (decided.created) {
      getMetrics().increment(M.paymentAttempt, { purpose: payment.purpose });
      await this.deps.audit.record({
        action: 'payments.payment.created',
        outcome: 'success',
        resource: { type: 'payment', id: payment.id },
        tenant: { organizationId: payment.organization_id, schoolId: payment.school_id },
        metadata: {
          amount: payment.amount,
          currency: payment.currency,
          couponId: payment.coupon_id,
          retryOf: payment.retry_of_payment_id,
          superseded: decided.superseded,
        },
      });
    }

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
        const repository = this.repository(trx);
        const locked = await repository.lockPayment(payment.id);
        if (!locked) throw AppError.notFound('payment');
        if (locked.provider_order_id) return locked;
        await repository.updatePayment(locked.id, {
          provider_order_id: order.orderId,
          status: locked.status === 'CREATED' ? 'PENDING' : locked.status,
        });
        getMetrics().increment(M.paymentPending, { purpose: locked.purpose });
        await repository.insertEvent({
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

  // --- POST /payments/verify ---------------------------------------------------------------

  private async verification(payment: PaymentRow): Promise<VerificationDto> {
    const account = await this.repository().accountStatus(payment.student_id);
    const accountStatus = account?.status ?? null;
    return {
      paymentStatus: attemptStatus(payment.status),
      accountStatus,
      examAccess: accountStatus === 'ACTIVE',
    };
  }

  private async reload(studentId: string, paymentId: string): Promise<PaymentRow> {
    const payment = await this.repository().findOwnPayment(studentId, paymentId);
    if (!payment) throw AppError.notFound('payment');
    return payment;
  }

  /**
   * The browser's checkout callback. Trusted only after the signature check; the payment's state
   * then comes from the gateway (`fetchPayment`). A gateway or network error answers PENDING and
   * the frontend polls the status endpoint.
   */
  async verify(principal: Principal, body: VerifyBody): Promise<VerificationDto> {
    const payment = await this.reload(principal.userId, body.paymentId);
    const { gateway } = this.deps;
    const signed =
      body.signature !== undefined &&
      gateway.verifyCheckoutSignature({
        orderId: body.gatewayOrderId,
        paymentId: body.gatewayPaymentId,
        signature: body.signature,
      });
    if (!signed || payment.provider_order_id !== body.gatewayOrderId) {
      this.deps.logger.warn(
        {
          paymentId: payment.id,
          signed,
          orderMatches: payment.provider_order_id === body.gatewayOrderId,
        },
        'payment verification rejected',
      );
      await this.deps.audit.record({
        action: 'payments.payment.verification-rejected',
        outcome: 'denied',
        resource: { type: 'payment', id: payment.id },
        tenant: { organizationId: payment.organization_id, schoolId: payment.school_id },
        metadata: { signed },
      });
      throw new AppError('PAYMENT_SIGNATURE_INVALID');
    }
    if (isPaid(payment.status) || payment.status === 'REFUNDED') {
      return this.verification(payment);
    }
    try {
      const charge = await gateway.fetchPayment(body.gatewayPaymentId);
      if (charge.orderId !== null && charge.orderId !== payment.provider_order_id) {
        this.deps.logger.warn(
          { paymentId: payment.id },
          'gateway payment belongs to another order',
        );
        return { ...(await this.verification(payment)), paymentStatus: 'PENDING' };
      }
      const options = { source: 'GATEWAY' as const, actorUserId: principal.userId };
      if (charge.status === 'captured') await this.lifecycle.succeed(payment.id, charge, options);
      else if (charge.status === 'failed') await this.lifecycle.fail(payment.id, charge, options);
    } catch (error) {
      if (!isProviderError(error)) throw error;
      this.deps.logger.warn(
        { err: error, paymentId: payment.id },
        'gateway unavailable during payment verification',
      );
      const current = await this.verification(payment);
      return current.paymentStatus === 'SUCCESS'
        ? current
        : { ...current, paymentStatus: 'PENDING' };
    }
    return this.verification(await this.reload(principal.userId, payment.id));
  }

  // --- GET /student/registration-fee/status/:paymentId -------------------------------------

  /** Asks the gateway about an open payment, at most once per interval per payment. */
  private async recheck(payment: PaymentRow): Promise<void> {
    if (!OPEN_STATUSES.includes(payment.status) || !payment.provider_order_id) return;
    const at = this.now().getTime();
    const last = this.lastGatewayCheck.get(payment.id);
    if (last !== undefined && at - last < GATEWAY_RECHECK_INTERVAL_MS) return;
    this.lastGatewayCheck.set(payment.id, at);
    if (this.lastGatewayCheck.size > 5_000) {
      for (const [id, when] of this.lastGatewayCheck) {
        if (at - when >= GATEWAY_RECHECK_INTERVAL_MS) this.lastGatewayCheck.delete(id);
      }
    }
    try {
      const charges = await this.deps.gateway.fetchOrderPayments(payment.provider_order_id);
      await this.lifecycle.syncFromGateway(payment, charges, { source: 'GATEWAY' });
    } catch (error) {
      if (!isProviderError(error)) throw error;
      this.deps.logger.warn(
        { err: error, paymentId: payment.id },
        'gateway status re-check failed',
      );
    }
  }

  async status(principal: Principal, paymentId: string): Promise<PaymentStatusDto> {
    if (!UUID.test(paymentId)) throw AppError.notFound('payment');
    let payment = await this.reload(principal.userId, paymentId);
    if (OPEN_STATUSES.includes(payment.status)) {
      await this.recheck(payment);
      payment = await this.reload(principal.userId, paymentId);
    }
    const verification = await this.verification(payment);
    const paidExists =
      isPaid(payment.status) ||
      (await this.repository().paidRegistrationFee(payment.student_id)) !== undefined;
    return {
      ...verification,
      paymentId: payment.id,
      amount: toApiAmount(toMinor(payment.amount)),
      currency: payment.currency,
      gatewayPaymentId: payment.provider_payment_id,
      paidAt: payment.paid_at?.toISOString() ?? null,
      receiptNumber: payment.receipt_number,
      retryAllowed: isRetryable(payment.status) && !paidExists,
      message: statusMessage(payment),
    };
  }

  // --- GET /student/payments ---------------------------------------------------------------

  async history(principal: Principal, query: HistoryQuery): Promise<HistoryDto> {
    const student = await this.student(principal);
    const { rows, total } = await this.repository().listHistory(
      student.user_id,
      query.limit,
      (query.page - 1) * query.limit,
    );
    return {
      payments: rows.map((row) => ({
        paymentId: row.id,
        receiptNumber: row.receipt_number,
        amount: toApiAmount(toMinor(row.amount)),
        currency: row.currency,
        status: historyStatus(row.status),
        paymentDate: (row.paid_at ?? row.created_at).toISOString(),
        receiptAvailable: isPaid(row.status) && row.receipt_number !== null,
      })),
      pagination: { page: query.page, limit: query.limit, total },
    };
  }

  // --- receipts ----------------------------------------------------------------------------

  private async paidReceipt(principal: Principal, paymentId: string) {
    if (!UUID.test(paymentId)) throw AppError.notFound('payment');
    const receipt = await this.repository().findReceipt(principal.userId, paymentId);
    if (!receipt) throw AppError.notFound('payment');
    if (!isPaid(receipt.status) || !receipt.receipt_number) {
      throw new AppError('RECEIPT_NOT_READY');
    }
    return { ...receipt, receipt_number: receipt.receipt_number };
  }

  async receipt(principal: Principal, paymentId: string): Promise<ReceiptFile> {
    const receipt = await this.paidReceipt(principal, paymentId);
    const method = await this.repository().chargeMethod(receipt.id);
    return renderReceiptPdf({ ...receipt, method }, this.deps.timeZone);
  }

  async resendReceipt(principal: Principal, paymentId: string, email: string): Promise<void> {
    const receipt = await this.paidReceipt(principal, paymentId);
    const now = this.now();
    if (receipt.receipt_emailed_at) {
      const waited = (now.getTime() - receipt.receipt_emailed_at.getTime()) / 1000;
      if (waited < RECEIPT_RESEND_COOLDOWN_SECONDS) {
        const retryAfter = Math.max(1, Math.ceil(RECEIPT_RESEND_COOLDOWN_SECONDS - waited));
        throw new AppError('RATE_LIMITED', {
          message: 'The receipt was emailed a moment ago. Please wait before sending it again.',
          headers: { [HEADERS.RETRY_AFTER]: String(retryAfter) },
        });
      }
    }
    const result = await this.lifecycle.sendReceiptEmail(receipt.student_id, receipt.id, {
      to: email,
      idempotencyKey: `payment-receipt:${receipt.id}:resend:${String(now.getTime())}`,
    });
    if (result !== 'queued') {
      throw new AppError('SERVICE_UNAVAILABLE', {
        message: 'The receipt email cannot be sent right now. Please try again later.',
      });
    }
    await this.deps.audit.record({
      action: 'payments.receipt.resent',
      outcome: 'success',
      resource: { type: 'payment', id: receipt.id },
      tenant: { organizationId: receipt.organization_id, schoolId: null },
      metadata: { to: maskEmail(email), receiptNumber: receipt.receipt_number },
    });
  }

  // --- POST /webhooks/payments/:gateway ----------------------------------------------------

  /**
   * A verified gateway event. De-duplicated on the gateway event id (recorded with the payment
   * transaction it creates), then the same transitions as verify are applied: captured / order
   * paid → SUCCESS, failed → FAILED. Unknown events and orders are acknowledged and ignored.
   */
  async handleWebhook(
    event: VerifiedWebhookEvent,
  ): Promise<{ received: true; duplicate: boolean; applied: boolean }> {
    const provider = this.deps.gateway.provider;
    const repository = this.repository();
    const duplicate = { received: true as const, duplicate: true, applied: false };
    if (await repository.webhookEventSeen(provider, event.eventId)) return duplicate;
    const scope = `payments-webhook:${provider}`;
    if ((await this.deps.idempotency?.claim(scope, event.eventId, 3_600)) === 'duplicate') {
      return duplicate;
    }
    try {
      const ignored = { received: true as const, duplicate: false, applied: false };
      if (!HANDLED_WEBHOOK_EVENTS.has(event.type)) return ignored;
      const charge = isPaymentWebhookPayload(event.payload) ? event.payload.payment : null;
      if (!charge?.orderId) return ignored;
      const payment = await repository.findByProviderOrder(provider, charge.orderId);
      if (!payment) {
        this.deps.logger.warn(
          { eventId: event.eventId, type: event.type },
          'payment webhook for an unknown order ignored',
        );
        return ignored;
      }
      const options = { source: 'WEBHOOK' as const, eventId: event.eventId };
      let result = null;
      if (charge.status === 'captured') {
        result = await this.lifecycle.succeed(payment.id, charge, options);
      } else if (charge.status === 'failed' && event.type === 'payment.failed') {
        result = await this.lifecycle.fail(payment.id, charge, options);
      }
      return { received: true, duplicate: false, applied: result?.kind === 'applied' };
    } catch (error) {
      // Let the gateway's retry be processed.
      await this.deps.idempotency?.release(scope, event.eventId);
      throw error;
    }
  }
}

/** Gateway webhook events that change a payment. */
export const HANDLED_WEBHOOK_EVENTS: ReadonlySet<string> = new Set([
  'payment.captured',
  'payment.failed',
  'order.paid',
]);

/** The student-readable explanation of a payment that did not succeed. */
export function statusMessage(payment: Pick<PaymentRow, 'status' | 'failure_message'>) {
  switch (payment.status) {
    case 'FAILED':
      return payment.failure_message ?? 'The payment did not go through.';
    case 'CANCELLED':
      return 'Payment not completed. You can start a new payment.';
    case 'REFUNDED':
      return 'This payment was refunded.';
    default:
      return null;
  }
}
