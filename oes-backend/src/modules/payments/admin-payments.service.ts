import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError } from '../../common/errors/app-error.js';
import type { BackgroundJob } from '../../common/jobs/polling-worker.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type {
  GatewayPayment,
  GatewayRefund,
  PaymentGateway,
} from '../../integrations/payments/payment-gateway.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { M } from '../../observability/metric-names.js';
import { getMetrics } from '../../observability/metrics.js';
import { resolvePeriod } from '../admin-dashboard/index.js';
import { todayInTimeZone } from '../auth/index.js';
import { FALLBACK_CURRENCY } from '../organization-revenue/index.js';

import {
  AdminPaymentsRepository,
  type PaymentRow,
  type RefundRow,
} from './admin-payments.repository.js';
import {
  adminPaymentStatus,
  checkRefund,
  containsPattern,
  displayStatus,
  isRefundAllowed,
  isRetryAllowed,
  PAID_STATUSES,
  refundableBalance,
  refundStatusOf,
  rowStatusesFor,
  rowStatusesForRefundStatus,
  statusAfterRefund,
} from './admin-payments.rules.js';
import type {
  PaymentDetailDto,
  PaymentListQuery,
  PaymentSummaryDto,
  RefundBody,
  RefundResultDto,
  RevenueQuery,
  RevenueReportDto,
} from './admin-payments.schemas.js';
import { type Minor, toApiAmount, toDecimalString, toGatewayAmount, toMinor } from './money.js';
import type { PaymentRowStatus } from './payments.tables.js';

/**
 * Called by the abandonment job when the gateway shows a payment we still hold as CREATED or
 * PENDING was captured. It must apply the normal SUCCESS transition (payment-lifecycle.ts).
 */
export type CapturedPaymentHandler = (input: {
  readonly paymentId: string;
  readonly organizationId: string;
  readonly gatewayPayment: GatewayPayment;
}) => Promise<void>;

export interface AdminPaymentsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly gateway: PaymentGateway;
  readonly logger: Logger;
  readonly timeZone: string;
  /** SUCCESS transition for captured payments found by the abandonment job. */
  readonly onCaptured?: CapturedPaymentHandler;
  readonly now?: () => Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MINUTE_MS = 60_000;
/** PENDING refunds are re-checked at the gateway at most this often. */
export const REFUND_RECHECK_AFTER_MS = MINUTE_MS;
/** CREATED / PENDING registration-fee payments older than this are checked and abandoned. */
export const ABANDON_AFTER_MS = 30 * MINUTE_MS;
/** An open payment whose gateway check was inconclusive is checked again after this. */
const ABANDON_RECHECK_MS = 5 * MINUTE_MS;

function minor(value: string): Minor {
  return toMinor(value);
}

function failureReason(row: { failure_message: string | null; failure_code: string | null }) {
  return row.failure_message ?? row.failure_code ?? null;
}

function toRefundDto(row: Pick<RefundRow, 'id' | 'payment_id' | 'amount' | 'currency' | 'status'>) {
  return {
    refundId: row.id,
    paymentId: row.payment_id,
    amount: toApiAmount(minor(row.amount)),
    currency: row.currency,
    status: row.status,
  } satisfies RefundResultDto;
}

/** Outcome of a refund request: `replayed` when the idempotency key was seen before. */
export interface RefundOutcome {
  readonly refund: RefundResultDto;
  readonly replayed: boolean;
}

/**
 * Organization Admin payment management (docs/admin-payments-api.md): payment list and details,
 * refunds, the revenue report, and the refund re-check and abandonment jobs. The organization
 * always comes from the session; a payment of another organization is a 404.
 */
export class AdminPaymentsService {
  constructor(private readonly deps: AdminPaymentsDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository(db: DbExecutor = this.deps.db) {
    return new AdminPaymentsRepository(db);
  }

  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  // --- reads ---------------------------------------------------------------------------------

  async list(principal: Principal, query: PaymentListQuery) {
    const organizationId = this.organizationOf(principal);
    if (query.from && query.to && query.to < query.from) {
      throw AppError.validation([{ field: 'query.to', issue: 'must not be earlier than from' }]);
    }
    let statuses: PaymentRowStatus[] | undefined;
    if (query.paymentStatus) statuses = rowStatusesFor(query.paymentStatus);
    if (query.refundStatus) {
      const byRefund = rowStatusesForRefundStatus(query.refundStatus);
      statuses = statuses ? statuses.filter((status) => byRefund.includes(status)) : byRefund;
    }
    const student = query.student;
    const { rows, total } = await this.repository().list(
      {
        organizationId,
        timeZone: this.deps.timeZone,
        ...(statuses ? { statuses } : {}),
        ...(query.examCycleId ? { examCycleId: query.examCycleId } : {}),
        ...(student
          ? {
              studentPattern: containsPattern(student),
              ...(UUID.test(student) ? { studentId: student.toLowerCase() } : {}),
            }
          : {}),
        ...(query.from ? { from: query.from } : {}),
        ...(query.to ? { to: query.to } : {}),
      },
      { limit: query.limit, offset: (query.page - 1) * query.limit },
    );
    return {
      payments: rows.map((row) => this.summary(row)),
      pagination: { page: query.page, limit: query.limit, total },
    };
  }

  async detail(principal: Principal, paymentId: string): Promise<PaymentDetailDto> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const payment = await repository.find(organizationId, paymentId);
    if (!payment) throw AppError.notFound('payment');
    const [attempts, events, refunds] = await Promise.all([
      repository.attempts(payment),
      repository.events(payment.id),
      repository.refunds(payment.id),
    ]);
    const paid = PAID_STATUSES.includes(payment.status);
    const captured = paid ? minor(payment.amount) : 0n;
    const refunded = minor(payment.amount_refunded);
    const pending = minor(payment.pending_refunds);
    const balance = paid
      ? refundableBalance({
          capturedMinor: captured,
          refundedMinor: refunded,
          pendingMinor: pending,
        })
      : 0n;
    return {
      ...this.summary(payment),
      capturedAmount: toApiAmount(captured),
      refundedAmount: toApiAmount(refunded),
      pendingRefundAmount: toApiAmount(pending),
      refundableBalance: toApiAmount(balance),
      attemptHistory: attempts.map((row) => ({
        attemptId: row.id,
        paymentId: row.id,
        status: adminPaymentStatus(row.status),
        amount: toApiAmount(minor(row.amount)),
        currency: row.currency,
        gatewayOrderId: row.provider_order_id,
        gatewayTransactionId: row.gateway_transaction_id,
        failureReason: failureReason(row),
        createdAt: row.created_at.toISOString(),
      })),
      statusHistory: events.map((event) => ({
        status: displayStatus(event.status),
        at: event.occurred_at.toISOString(),
        source: event.source,
        note: event.note,
      })),
      refunds: refunds.map((row) => ({
        refundId: row.id,
        amount: toApiAmount(minor(row.amount)),
        currency: row.currency,
        status: row.status,
        reason: row.reason,
        gatewayRefundId: row.provider_refund_id,
        failureReason: row.failure_reason,
        requestedAt: row.requested_at.toISOString(),
        requestedBy: row.requested_by_name,
        completedAt: row.completed_at?.toISOString() ?? null,
      })),
    };
  }

  private summary(row: PaymentRow): PaymentSummaryDto {
    const paid = PAID_STATUSES.includes(row.status);
    const balance = paid
      ? refundableBalance({
          capturedMinor: minor(row.amount),
          refundedMinor: minor(row.amount_refunded),
          pendingMinor: minor(row.pending_refunds),
        })
      : 0n;
    return {
      paymentId: row.id,
      studentId: row.student_id,
      studentName: row.student_name,
      purpose: row.purpose,
      amount: toApiAmount(minor(row.amount)),
      currency: row.currency,
      paymentStatus: adminPaymentStatus(row.status),
      refundStatus: refundStatusOf(row.status),
      gatewayOrderId: row.provider_order_id,
      gatewayTransactionId: row.gateway_transaction_id,
      failureReason: failureReason(row),
      paymentDate: (row.paid_at ?? row.created_at).toISOString(),
      createdAt: row.created_at.toISOString(),
      examCycleId: row.exam_cycle_id,
      receiptNumber: row.receipt_number,
      retryAllowed: isRetryAllowed(row.status, row.has_success),
      refundAllowed: isRefundAllowed(row.status, balance),
    };
  }

  // --- refunds -------------------------------------------------------------------------------

  /**
   * Starts a refund. Idempotent per (payment, idempotency key): a repeated request returns the
   * refund it created and never calls the gateway twice. The refund row is committed before the
   * gateway call, so a crash or gateway error leaves it PENDING for the re-check job.
   */
  async requestRefund(
    principal: Principal,
    paymentId: string,
    body: RefundBody,
    headerKey: string | undefined,
  ): Promise<RefundOutcome> {
    const organizationId = this.organizationOf(principal);
    if (headerKey !== undefined && headerKey !== body.idempotencyKey) {
      throw AppError.validation([
        { field: 'header.idempotency-key', issue: 'must equal body.idempotencyKey' },
      ]);
    }
    const amountMinor = toMinor(body.amount);
    const reason = body.reason.trim();

    const existing = await this.repository().refundByKey(
      organizationId,
      paymentId,
      body.idempotencyKey,
    );
    if (existing) return this.replay(existing, amountMinor);

    let created: { id: string; currency: string; providerPaymentId: string; amount: string };
    try {
      created = await withTransaction(this.deps.db, async (trx) => {
        const repository = this.repository(trx);
        const payment = await repository.lockPayment(organizationId, paymentId);
        if (!payment) throw AppError.notFound('payment');
        const pending = minor(await repository.pendingRefundTotal(payment.id));
        const balance = refundableBalance({
          capturedMinor: minor(payment.amount),
          refundedMinor: minor(payment.amount_refunded),
          pendingMinor: pending,
        });
        const check = checkRefund(payment.status, amountMinor, balance);
        if (!check.ok && check.reason === 'NOT_ELIGIBLE') {
          throw new AppError('PAYMENT_NOT_REFUNDABLE');
        }
        if (!check.ok) {
          throw new AppError('REFUND_EXCEEDS_BALANCE', {
            details: [
              {
                field: 'body.amount',
                issue: `at most ${toDecimalString(balance)} can be refunded`,
              },
            ],
          });
        }
        if (!payment.provider_payment_id) {
          throw new AppError('PAYMENT_NOT_REFUNDABLE', {
            message: 'This payment has no gateway payment to refund.',
          });
        }
        const amount = toDecimalString(amountMinor);
        const refund = await repository.insertRefund({
          organizationId,
          paymentId: payment.id,
          amount,
          currency: payment.currency,
          reason,
          idempotencyKey: body.idempotencyKey,
          requestedBy: principal.userId,
        });
        await repository.insertEvent({
          paymentId: payment.id,
          status: 'REFUND_REQUESTED',
          source: 'ADMIN',
          note: `Refund of ${amount} ${payment.currency} requested`,
          actorUserId: principal.userId,
          at: this.now(),
        });
        return {
          id: refund.id,
          currency: payment.currency,
          providerPaymentId: payment.provider_payment_id,
          amount,
        };
      });
    } catch (error: unknown) {
      // Two requests with the same key raced: the loser returns the winner's refund.
      if (uniqueViolationConstraint(error) === 'uq_payment_refunds_idempotency') {
        const winner = await this.repository().refundByKey(
          organizationId,
          paymentId,
          body.idempotencyKey,
        );
        if (winner) return this.replay(winner, amountMinor);
      }
      throw error;
    }

    await this.deps.audit.record({
      action: 'payments.refund.requested',
      outcome: 'success',
      resource: { type: 'payment-refund', id: created.id },
      tenant: { organizationId },
      metadata: { paymentId, amount: created.amount, currency: created.currency, reason },
    });

    let gatewayRefund: GatewayRefund;
    try {
      gatewayRefund = await this.deps.gateway.createRefund({
        paymentId: created.providerPaymentId,
        amountMinor: toGatewayAmount(amountMinor),
        idempotencyKey: created.id,
        notes: { refundId: created.id, paymentId },
      });
    } catch (error: unknown) {
      this.deps.logger.warn(
        { err: error, refundId: created.id, paymentId },
        'refund gateway call failed; left PENDING for the re-check job',
      );
      throw new AppError('UPSTREAM_ERROR', {
        message: 'The refund was recorded but its outcome is not confirmed yet. Check again later.',
        cause: error,
      });
    }
    const status = await this.settleRefund(created.id, gatewayRefund, 'ADMIN', principal.userId);
    return {
      refund: {
        refundId: created.id,
        paymentId,
        amount: toApiAmount(amountMinor),
        currency: created.currency,
        status,
      },
      replayed: false,
    };
  }

  private replay(existing: RefundRow, amountMinor: Minor): RefundOutcome {
    if (minor(existing.amount) !== amountMinor) {
      throw AppError.conflict('This idempotency key was already used for a different refund.');
    }
    return { refund: toRefundDto(existing), replayed: true };
  }

  /**
   * Applies the gateway's answer to a PENDING refund (request or re-check). `processed` settles
   * it and updates the payment; `failed` marks it FAILED; `pending` leaves it for the next check.
   * Returns the refund's status afterwards.
   */
  async settleRefund(
    refundId: string,
    gatewayRefund: GatewayRefund,
    source: 'ADMIN' | 'SYSTEM',
    actorUserId: string | null,
  ): Promise<'PENDING' | 'SUCCESS' | 'FAILED'> {
    const now = this.now();
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = this.repository(trx);
      const refund = await repository.lockRefund(refundId);
      if (!refund) return null;
      if (refund.status !== 'PENDING') return { status: refund.status, refund, changed: false };
      if (gatewayRefund.status === 'pending') {
        if (refund.provider_refund_id !== gatewayRefund.refundId) {
          await trx
            .updateTable('payment_refunds')
            .set({ provider_refund_id: gatewayRefund.refundId })
            .where('id', '=', refund.id)
            .execute();
        }
        return { status: 'PENDING' as const, refund, changed: false };
      }
      if (gatewayRefund.status === 'failed') {
        await trx
          .updateTable('payment_refunds')
          .set({
            status: 'FAILED',
            provider_refund_id: gatewayRefund.refundId,
            failure_reason: 'The gateway declined the refund.',
            completed_at: now,
          })
          .where('id', '=', refund.id)
          .execute();
        await repository.insertEvent({
          paymentId: refund.payment_id,
          status: 'REFUND_FAILED',
          source,
          note: `Refund of ${refund.amount} ${refund.currency} failed at the gateway`,
          actorUserId,
          at: now,
        });
        return { status: 'FAILED' as const, refund, changed: true };
      }
      // processed
      const payment = await repository.lockPayment(refund.organization_id, refund.payment_id);
      if (!payment) return null;
      const refundedMinor = minor(payment.amount_refunded) + minor(refund.amount);
      const status = statusAfterRefund(minor(payment.amount), refundedMinor);
      await trx
        .updateTable('payment_refunds')
        .set({ status: 'SUCCESS', provider_refund_id: gatewayRefund.refundId, completed_at: now })
        .where('id', '=', refund.id)
        .execute();
      await trx
        .updateTable('payments')
        .set({ amount_refunded: toDecimalString(refundedMinor), status })
        .where('id', '=', payment.id)
        .execute();
      await trx
        .insertInto('payment_transactions')
        .values({
          payment_id: payment.id,
          type: 'REFUND',
          status: 'SUCCEEDED',
          amount: refund.amount,
          currency: refund.currency,
          provider: payment.provider,
          provider_transaction_id: gatewayRefund.refundId,
          provider_status: gatewayRefund.status,
          occurred_at: now,
        })
        .execute();
      await repository.insertEvent({
        paymentId: payment.id,
        status,
        source,
        note: `Refund of ${refund.amount} ${refund.currency} processed`,
        actorUserId,
        at: now,
      });
      return { status: 'SUCCESS' as const, refund, changed: true };
    });
    if (!result) return 'PENDING';
    if (result.changed) {
      getMetrics().increment(M.paymentRefund, {
        result: result.status === 'SUCCESS' ? 'success' : 'failure',
      });
      await this.deps.audit.record({
        action:
          result.status === 'SUCCESS' ? 'payments.refund.succeeded' : 'payments.refund.failed',
        outcome: result.status === 'SUCCESS' ? 'success' : 'failure',
        ...(source === 'SYSTEM' ? { actor: { type: 'system' as const } } : {}),
        resource: { type: 'payment-refund', id: refundId },
        tenant: { organizationId: result.refund.organization_id },
        metadata: {
          paymentId: result.refund.payment_id,
          amount: result.refund.amount,
          currency: result.refund.currency,
          gatewayRefundId: gatewayRefund.refundId,
        },
      });
    }
    return result.status;
  }

  // --- revenue report ------------------------------------------------------------------------

  async revenue(principal: Principal, query: RevenueQuery): Promise<RevenueReportDto> {
    const organizationId = this.organizationOf(principal);
    const now = this.now();
    const timeZone = this.deps.timeZone;
    const period =
      query.from === undefined && query.to === undefined
        ? currentMonth(todayInTimeZone(now, timeZone))
        : resolvePeriod(query, now, timeZone);
    const repository = this.repository();
    const currency = (await repository.currencies(organizationId))[0] ?? FALLBACK_CURRENCY;
    const figures = await repository.revenue({
      organizationId,
      currency,
      from: period.from,
      to: period.to,
      timeZone,
      examCycleId: query.examCycleId,
    });
    const gross = minor(figures.gross);
    const refunded = minor(figures.refunded);
    return {
      currency,
      from: period.from,
      to: period.to,
      timeZone,
      examCycleId: query.examCycleId ?? null,
      grossCollections: toApiAmount(gross),
      successfulRefunds: toApiAmount(refunded),
      netCollections: toApiAmount(gross - refunded),
      pendingRefunds: toApiAmount(minor(figures.pending)),
      failedRefunds: toApiAmount(minor(figures.failed)),
    };
  }

  // --- jobs ----------------------------------------------------------------------------------

  /** Re-checks one PENDING refund at the gateway. */
  refundRecheckJob(): BackgroundJob {
    return { name: 'payment-refund-recheck', runOnce: () => this.recheckOneRefund() };
  }

  /** `organizationId` limits the claim to one organization (tests). */
  async recheckOneRefund(organizationId?: string): Promise<boolean> {
    const claimed = await this.repository().claimPendingRefund(
      new Date(this.now().getTime() - REFUND_RECHECK_AFTER_MS),
      organizationId,
    );
    if (!claimed) return false;
    if (!claimed.provider_payment_id) {
      this.deps.logger.error({ refundId: claimed.id }, 'pending refund without gateway payment');
      return true;
    }
    try {
      // Without a gateway refund id the original call never answered: repeat it. The gateway
      // deduplicates on our refund id, so this never refunds twice.
      const gatewayRefund = claimed.provider_refund_id
        ? await this.deps.gateway.fetchRefund(
            claimed.provider_payment_id,
            claimed.provider_refund_id,
          )
        : await this.deps.gateway.createRefund({
            paymentId: claimed.provider_payment_id,
            amountMinor: toGatewayAmount(minor(claimed.amount)),
            idempotencyKey: claimed.id,
            notes: { refundId: claimed.id, paymentId: claimed.payment_id },
          });
      await this.settleRefund(claimed.id, gatewayRefund, 'SYSTEM', null);
    } catch (error: unknown) {
      this.deps.logger.warn(
        { err: error, refundId: claimed.id },
        'refund re-check failed; will retry',
      );
    }
    return true;
  }

  /** Checks one stale CREATED/PENDING registration-fee payment and abandons it if unpaid. */
  abandonmentJob(): BackgroundJob {
    return { name: 'payment-abandonment', runOnce: () => this.checkOneStalePayment() };
  }

  /** `organizationId` limits the claim to one organization (tests). */
  async checkOneStalePayment(organizationId?: string): Promise<boolean> {
    const now = this.now();
    const claimed = await this.repository().claimStalePayment(
      new Date(now.getTime() - ABANDON_AFTER_MS),
      new Date(now.getTime() - ABANDON_RECHECK_MS),
      organizationId,
    );
    if (!claimed) return false;
    let gatewayPayments: readonly GatewayPayment[] = [];
    if (claimed.provider_order_id) {
      try {
        gatewayPayments = await this.deps.gateway.fetchOrderPayments(claimed.provider_order_id);
      } catch (error: unknown) {
        this.deps.logger.warn({ err: error, paymentId: claimed.id }, 'abandonment check failed');
        return true;
      }
    }
    const captured = gatewayPayments.find((payment) => payment.status === 'captured');
    if (captured) {
      if (!this.deps.onCaptured) {
        this.deps.logger.warn(
          { paymentId: claimed.id },
          'captured payment found but no SUCCESS transition is wired; left for the next check',
        );
        return true;
      }
      await this.deps.onCaptured({
        paymentId: claimed.id,
        organizationId: claimed.organization_id,
        gatewayPayment: captured,
      });
      return true;
    }
    // Authorized money may still be captured: look again later.
    if (gatewayPayments.some((payment) => payment.status === 'authorized')) return true;

    const abandoned = await withTransaction(this.deps.db, async (trx) => {
      const repository = this.repository(trx);
      if (!(await repository.abandon(claimed.id))) return false;
      await repository.insertEvent({
        paymentId: claimed.id,
        status: 'CANCELLED',
        source: 'SYSTEM',
        note: 'abandoned',
        actorUserId: null,
        at: now,
      });
      return true;
    });
    if (abandoned) {
      await this.deps.audit.record({
        action: 'payments.payment.abandoned',
        outcome: 'success',
        actor: { type: 'system' },
        resource: { type: 'payment', id: claimed.id },
        tenant: { organizationId: claimed.organization_id },
        metadata: { previousStatus: claimed.status },
      });
    }
    return true;
  }
}

/** First to last day of the month that contains `today` (YYYY-MM-DD). */
export function currentMonth(today: string): { from: string; to: string } {
  const [year = 1970, month = 1] = today.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return { from: `${String(year)}-${mm}-01`, to: `${String(year)}-${mm}-${String(last)}` };
}
