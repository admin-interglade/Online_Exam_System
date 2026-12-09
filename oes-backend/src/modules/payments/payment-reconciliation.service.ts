import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError } from '../../common/errors/app-error.js';
import {
  buildPageMeta,
  type PaginationQuery,
  toLimitOffset,
} from '../../common/http/pagination.js';
import type { BackgroundJob } from '../../common/jobs/polling-worker.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import { isProviderError } from '../../integrations/errors.js';
import type {
  GatewayPayment,
  PaymentGateway,
} from '../../integrations/payments/payment-gateway.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { todayInTimeZone } from '../auth/index.js';
import { FALLBACK_CURRENCY } from '../organization-revenue/index.js';

import { toApiAmount, toDecimalString, toMinor } from './money.js';
import {
  type InternalPaymentRow,
  type MismatchRow,
  PaymentReconciliationRepository,
  type RunRow,
} from './payment-reconciliation.repository.js';
import {
  MANUAL_RUN_COOLDOWN_SECONDS,
  matchPayments,
  MAX_DIRECT_FETCHES,
  previousDay,
  RECONCILIATION_LOCK_TIMEOUT_MINUTES,
  RECONCILIATION_MAX_ATTEMPTS,
  runOutcome,
  scheduledRunKey,
} from './payment-reconciliation.rules.js';
import type { MismatchDto, RunDto, RunRequestResultDto } from './payment-reconciliation.schemas.js';

export interface PaymentReconciliationDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly gateway: PaymentGateway;
  readonly logger: Logger;
  readonly timeZone: string;
  readonly now?: () => Date;
}

function nullableAmount(value: string | null): number | null {
  return value === null ? null : toApiAmount(toMinor(value));
}

function toRunDto(row: RunRow): RunDto {
  return {
    id: row.id,
    status: row.status,
    trigger: row.trigger,
    executedAt: row.executed_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    periodStart: row.period_start,
    periodEnd: row.period_end,
    totals: {
      processed: row.processed_count,
      matched: row.matched_count,
      mismatched: row.mismatched_count,
      missing: row.missing_count,
      unresolved: Number(row.unresolved_count),
    },
    amountDiscrepancy: {
      amount: toApiAmount(toMinor(row.discrepancy_amount)),
      currency: row.currency,
    },
    errors: row.errors,
    warnings: row.warnings,
  };
}

function toMismatchDto(row: MismatchRow): MismatchDto {
  return {
    id: row.id,
    type: row.type as MismatchDto['type'],
    missingFrom: row.missing_from,
    internalReference: row.internal_reference,
    gatewayReference: row.gateway_reference,
    internalAmount: nullableAmount(row.internal_amount),
    gatewayAmount: nullableAmount(row.gateway_amount),
    currency: row.currency,
    internalStatus: row.internal_status,
    gatewayStatus: row.gateway_status,
    detectedAt: row.detected_at.toISOString(),
    investigationStatus: row.investigation_status,
    reason: row.reason,
    resolutionNotes: row.resolution_notes,
  };
}

function message(error: unknown): string {
  if (isProviderError(error)) return `The payment gateway failed (${error.kind}).`;
  return 'The reconciliation could not be completed.';
}

/**
 * Daily and manual comparison of our payments with the gateway's (docs/admin-payments-api.md).
 * A request only records an IN_PROGRESS run; the worker job claims it, compares, and writes the
 * totals and mismatches. One run per organization is in progress at a time (partial unique
 * index), and a manual request key always maps to the same run.
 */
export class PaymentReconciliationService {
  constructor(private readonly deps: PaymentReconciliationDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository() {
    return new PaymentReconciliationRepository(this.deps.db);
  }

  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  async listRuns(principal: Principal, query: PaginationQuery) {
    const organizationId = this.organizationOf(principal);
    const { limit, offset } = toLimitOffset(query);
    const { rows, total } = await this.repository().listRuns(organizationId, limit, offset);
    return { items: rows.map(toRunDto), pagination: buildPageMeta(query, total) };
  }

  async listMismatches(principal: Principal, runId: string, query: PaginationQuery) {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const run = await repository.findRun(organizationId, runId);
    if (!run) throw AppError.notFound('reconciliation run');
    const { limit, offset } = toLimitOffset(query);
    const { rows, total } = await repository.listMismatches(run.id, limit, offset);
    return { items: rows.map(toMismatchDto), pagination: buildPageMeta(query, total) };
  }

  /** Starts a manual run for yesterday (organization time zone). Idempotent per key. */
  async requestRun(
    principal: Principal,
    idempotencyKey: string,
  ): Promise<{ result: RunRequestResultDto; replayed: boolean }> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const existing = await repository.findRunByKey(organizationId, idempotencyKey);
    if (existing)
      return { result: { runId: existing.id, status: existing.status }, replayed: true };

    const now = this.now();
    const last = await repository.latestManualRunAt(organizationId);
    if (last) {
      const waitMs = last.getTime() + MANUAL_RUN_COOLDOWN_SECONDS * 1000 - now.getTime();
      if (waitMs > 0) {
        throw new AppError('RATE_LIMITED', {
          message:
            'A reconciliation was requested a moment ago. Please wait before running another.',
          headers: { 'Retry-After': String(Math.ceil(waitMs / 1000)) },
        });
      }
    }
    if (await repository.hasRunInProgress(organizationId)) {
      throw new AppError('RECONCILIATION_IN_PROGRESS');
    }
    const period = previousDay(todayInTimeZone(now, this.deps.timeZone));
    let run: { id: string; status: RunRequestResultDto['status'] };
    try {
      run = await repository.insertRun({
        organizationId,
        trigger: 'MANUAL',
        period,
        idempotencyKey,
        requestedBy: principal.userId,
        currency: FALLBACK_CURRENCY,
      });
    } catch (error: unknown) {
      const constraint = uniqueViolationConstraint(error);
      if (constraint === 'uq_payment_reconciliation_runs_idempotency') {
        const winner = await repository.findRunByKey(organizationId, idempotencyKey);
        if (winner) return { result: { runId: winner.id, status: winner.status }, replayed: true };
      }
      if (constraint === 'uq_payment_reconciliation_runs_in_progress') {
        throw new AppError('RECONCILIATION_IN_PROGRESS');
      }
      throw error;
    }
    await this.deps.audit.record({
      action: 'payments.reconciliation.requested',
      outcome: 'success',
      resource: { type: 'payment-reconciliation-run', id: run.id },
      tenant: { organizationId },
      metadata: { trigger: 'MANUAL', periodStart: period, periodEnd: period },
    });
    return { result: { runId: run.id, status: run.status }, replayed: false };
  }

  // --- jobs ----------------------------------------------------------------------------------

  /** Creates one SCHEDULED run per organization per day (for yesterday). */
  schedulerJob(): BackgroundJob {
    return { name: 'payment-reconciliation-scheduler', runOnce: () => this.scheduleOne() };
  }

  /** `organizationId` limits the job to one organization (tests). */
  async scheduleOne(organizationId?: string): Promise<boolean> {
    const today = todayInTimeZone(this.now(), this.deps.timeZone);
    const key = scheduledRunKey(today);
    const repository = this.repository();
    const due = await repository.organizationDueForSchedule(key, organizationId);
    if (!due) return false;
    const period = previousDay(today);
    const inserted = await repository.insertScheduledRun(due, period, key, FALLBACK_CURRENCY);
    if (inserted) {
      await this.deps.audit.record({
        action: 'payments.reconciliation.scheduled',
        outcome: 'success',
        actor: { type: 'system' },
        resource: { type: 'payment-reconciliation-run', id: inserted.id },
        tenant: { organizationId: due },
        metadata: { trigger: 'SCHEDULED', periodStart: period, periodEnd: period },
      });
    }
    return inserted !== undefined;
  }

  /** Processes one IN_PROGRESS run. */
  workerJob(): BackgroundJob {
    return { name: 'payment-reconciliation', runOnce: () => this.processOne() };
  }

  /** `organizationId` limits the claim to one organization (tests). */
  async processOne(organizationId?: string): Promise<boolean> {
    const now = this.now();
    const repository = this.repository();
    const claimed = await repository.claimRun(
      now,
      new Date(now.getTime() - RECONCILIATION_LOCK_TIMEOUT_MINUTES * 60_000),
      organizationId,
    );
    if (!claimed) return false;
    if (claimed.attempts > RECONCILIATION_MAX_ATTEMPTS) {
      await this.fail(claimed.id, claimed.organization_id, claimed.currency, [
        'The reconciliation could not be completed after several attempts.',
      ]);
      return true;
    }
    try {
      await this.reconcile(claimed);
    } catch (error: unknown) {
      const errors = [message(error)];
      if (claimed.attempts >= RECONCILIATION_MAX_ATTEMPTS) {
        this.deps.logger.error({ err: error, runId: claimed.id }, 'reconciliation failed');
        await this.fail(claimed.id, claimed.organization_id, claimed.currency, errors);
      } else {
        this.deps.logger.warn({ err: error, runId: claimed.id }, 'reconciliation will retry');
        await repository.release(claimed.id, errors);
      }
    }
    return true;
  }

  private async fail(runId: string, organizationId: string, currency: string, errors: string[]) {
    await this.repository().finish(runId, {
      status: 'FAILED',
      processed: 0,
      matched: 0,
      mismatched: 0,
      missing: 0,
      discrepancy: '0.00',
      currency,
      errors,
      warnings: [],
      completedAt: this.now(),
    });
    await this.deps.audit.record({
      action: 'payments.reconciliation.failed',
      outcome: 'failure',
      actor: { type: 'system' },
      resource: { type: 'payment-reconciliation-run', id: runId },
      tenant: { organizationId },
      metadata: { errors },
    });
  }

  private async reconcile(run: {
    id: string;
    organization_id: string;
    period_start: string;
    period_end: string;
    currency: string;
  }): Promise<void> {
    const gateway = this.deps.gateway;
    const repository = this.repository();
    const bounds = await repository.periodBounds(
      run.period_start,
      run.period_end,
      this.deps.timeZone,
    );
    // A listing failure is retried (the whole run depends on it).
    const listed = await gateway.listPayments({ from: bounds.from, to: bounds.to });

    const orderIds = [...new Set(listed.flatMap((item) => (item.orderId ? [item.orderId] : [])))];
    const paymentIds = listed.map((item) => item.paymentId);
    const foreign = await repository.foreignReferences(
      run.organization_id,
      gateway.provider,
      orderIds,
      paymentIds,
    );
    const ours = listed.filter(
      (item) => !foreign.has(item.paymentId) && !(item.orderId && foreign.has(item.orderId)),
    );
    const rows = await repository.internalPayments({
      organizationId: run.organization_id,
      provider: gateway.provider,
      from: bounds.from,
      to: bounds.to,
      orderIds,
      paymentIds,
    });

    // Paid in the period but created at the gateway earlier: fetch those one by one.
    const errors: string[] = [];
    const warnings: string[] = [];
    const listedIds = new Set(paymentIds);
    const listedOrders = new Set(orderIds);
    const toFetch = rows.filter(
      (row) =>
        row.in_period &&
        ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(row.status) &&
        row.provider_payment_id !== null &&
        !listedIds.has(row.provider_payment_id) &&
        !(row.provider_order_id && listedOrders.has(row.provider_order_id)),
    );
    if (toFetch.length > MAX_DIRECT_FETCHES) {
      warnings.push(
        `${String(toFetch.length - MAX_DIRECT_FETCHES)} payments were not looked up individually at the gateway`,
      );
    }
    const fetched: GatewayPayment[] = [];
    for (const row of toFetch.slice(0, MAX_DIRECT_FETCHES)) {
      try {
        fetched.push(await gateway.fetchPayment(row.provider_payment_id ?? ''));
      } catch (error: unknown) {
        if (isProviderError(error) && error.kind === 'not_found') continue;
        errors.push(`Payment ${row.id} could not be looked up at the gateway.`);
      }
    }

    const result = matchPayments(
      rows.map((row: InternalPaymentRow) => ({
        id: row.id,
        studentId: row.student_id,
        purpose: row.purpose,
        status: row.status,
        amountMinor: toMinor(row.amount),
        refundedMinor: toMinor(row.amount_refunded),
        currency: row.currency,
        providerOrderId: row.provider_order_id,
        providerPaymentId: row.provider_payment_id,
        inPeriod: row.in_period,
      })),
      [...ours, ...fetched],
    );
    warnings.push(...result.warnings);
    const unknown = result.mismatches.filter(
      (item) => item.missingFrom === 'INTERNAL' && item.paymentId === null,
    ).length;
    if (unknown > 0) {
      warnings.push(
        `${String(unknown)} gateway payments match no payment record of any organization`,
      );
    }

    const detectedAt = this.now();
    const currency = result.currency ?? run.currency;
    const status = runOutcome(result.mismatches.length, errors.length);
    await withTransaction(this.deps.db, async (trx) => {
      const scoped = new PaymentReconciliationRepository(trx);
      await scoped.replaceMismatches(
        run.id,
        run.organization_id,
        result.mismatches.map((item) => ({
          payment_id: item.paymentId,
          type: item.type,
          missing_from: item.missingFrom,
          internal_reference: item.internalReference,
          gateway_reference: item.gatewayReference,
          internal_amount:
            item.internalAmountMinor === null ? null : toDecimalString(item.internalAmountMinor),
          gateway_amount:
            item.gatewayAmountMinor === null ? null : toDecimalString(item.gatewayAmountMinor),
          currency: item.currency,
          internal_status: item.internalStatus,
          gateway_status: item.gatewayStatus?.slice(0, 50) ?? null,
          reason: item.reason.slice(0, 500),
          detected_at: detectedAt,
        })),
      );
      await scoped.finish(run.id, {
        status,
        processed: result.processed,
        matched: result.matched,
        mismatched: result.mismatches.length,
        missing: result.missing,
        discrepancy: toDecimalString(result.discrepancyMinor),
        currency,
        errors,
        warnings,
        completedAt: detectedAt,
      });
    });
    await this.deps.audit.record({
      action: 'payments.reconciliation.completed',
      outcome: 'success',
      actor: { type: 'system' },
      resource: { type: 'payment-reconciliation-run', id: run.id },
      tenant: { organizationId: run.organization_id },
      metadata: {
        status,
        processed: result.processed,
        mismatched: result.mismatches.length,
        missing: result.missing,
        discrepancy: toDecimalString(result.discrepancyMinor),
      },
    });
  }
}
