import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type {
  MismatchType,
  PaymentReconciliationRunsTable,
  PaymentRowStatus,
  ReconciliationRunStatus,
} from './payments.tables.js';

import './payments.tables.js';

/** Data access for payment reconciliation runs and mismatches. Organization-scoped. */

export interface RunRow {
  id: string;
  organization_id: string;
  status: ReconciliationRunStatus;
  trigger: PaymentReconciliationRunsTable['trigger'];
  period_start: string;
  period_end: string;
  processed_count: number;
  matched_count: number;
  mismatched_count: number;
  missing_count: number;
  discrepancy_amount: string;
  currency: string;
  errors: string[];
  warnings: string[];
  attempts: number;
  executed_at: Date | null;
  created_at: Date;
  unresolved_count: string;
}

export interface MismatchRow {
  id: string;
  type: string;
  missing_from: 'INTERNAL' | 'GATEWAY' | null;
  internal_reference: string | null;
  gateway_reference: string | null;
  internal_amount: string | null;
  gateway_amount: string | null;
  currency: string | null;
  internal_status: string | null;
  gateway_status: string | null;
  reason: string | null;
  investigation_status: 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED';
  resolution_notes: string | null;
  detected_at: Date;
}

export interface InternalPaymentRow {
  id: string;
  student_id: string;
  purpose: 'REGISTRATION_FEE' | 'EXAM_FEE';
  status: PaymentRowStatus;
  amount: string;
  amount_refunded: string;
  currency: string;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  in_period: boolean;
}

const RUN_COLUMNS = sql`
  r.id, r.organization_id, r.status, r.trigger, r.period_start::text as period_start,
  r.period_end::text as period_end, r.processed_count, r.matched_count, r.mismatched_count,
  r.missing_count, r.discrepancy_amount::text as discrepancy_amount, r.currency, r.errors,
  r.warnings, r.attempts, r.executed_at, r.created_at,
  (select count(*) from payment_reconciliation_mismatches m
    where m.run_id = r.id and m.investigation_status <> 'RESOLVED')::text as unresolved_count
`;

export class PaymentReconciliationRepository {
  constructor(private readonly db: DbExecutor) {}

  async listRuns(organizationId: string, limit: number, offset: number) {
    const [rows, total] = await Promise.all([
      sql<RunRow>`
        select ${RUN_COLUMNS} from payment_reconciliation_runs r
        where r.organization_id = ${organizationId}
        order by r.created_at desc, r.id desc
        limit ${limit} offset ${offset}
      `.execute(this.db),
      this.db
        .selectFrom('payment_reconciliation_runs')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('organization_id', '=', organizationId)
        .executeTakeFirst(),
    ]);
    return { rows: rows.rows, total: Number(total?.count ?? 0) };
  }

  async findRun(organizationId: string, runId: string): Promise<RunRow | undefined> {
    const { rows } = await sql<RunRow>`
      select ${RUN_COLUMNS} from payment_reconciliation_runs r
      where r.organization_id = ${organizationId} and r.id = ${runId}
    `.execute(this.db);
    return rows[0];
  }

  async findRunByKey(organizationId: string, key: string) {
    return this.db
      .selectFrom('payment_reconciliation_runs')
      .select(['id', 'status'])
      .where('organization_id', '=', organizationId)
      .where('idempotency_key', '=', key)
      .executeTakeFirst();
  }

  async latestManualRunAt(organizationId: string): Promise<Date | null> {
    const row = await this.db
      .selectFrom('payment_reconciliation_runs')
      .select('created_at')
      .where('organization_id', '=', organizationId)
      .where('trigger', '=', 'MANUAL')
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row?.created_at ?? null;
  }

  async hasRunInProgress(organizationId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('payment_reconciliation_runs')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where('status', '=', 'IN_PROGRESS')
      .executeTakeFirst();
    return row !== undefined;
  }

  async insertRun(values: {
    organizationId: string;
    trigger: 'SCHEDULED' | 'MANUAL';
    period: string;
    idempotencyKey: string;
    requestedBy: string | null;
    currency: string;
  }) {
    return this.db
      .insertInto('payment_reconciliation_runs')
      .values({
        organization_id: values.organizationId,
        trigger: values.trigger,
        period_start: values.period,
        period_end: values.period,
        idempotency_key: values.idempotencyKey,
        requested_by: values.requestedBy,
        currency: values.currency,
        errors: '[]',
        warnings: '[]',
      })
      .returning(['id', 'status'])
      .executeTakeFirstOrThrow();
  }

  /** Inserts a scheduled run unless any unique index (same key, run in progress) refuses it. */
  async insertScheduledRun(organizationId: string, period: string, key: string, currency: string) {
    return this.db
      .insertInto('payment_reconciliation_runs')
      .values({
        organization_id: organizationId,
        trigger: 'SCHEDULED',
        period_start: period,
        period_end: period,
        idempotency_key: key,
        currency,
        errors: '[]',
        warnings: '[]',
      })
      .onConflict((conflict) => conflict.doNothing())
      .returning('id')
      .executeTakeFirst();
  }

  /** An active organization without today's scheduled run and without a run in progress. */
  async organizationDueForSchedule(key: string, only?: string): Promise<string | undefined> {
    const { rows } = await sql<{ id: string }>`
      select o.id from organizations o
      where o.is_active ${only ? sql`and o.id = ${only}` : sql``}
        and not exists (
          select 1 from payment_reconciliation_runs r
          where r.organization_id = o.id and (r.idempotency_key = ${key} or r.status = 'IN_PROGRESS'))
      order by o.id
      limit 1
    `.execute(this.db);
    return rows[0]?.id;
  }

  async listMismatches(runId: string, limit: number, offset: number) {
    const [rows, total] = await Promise.all([
      sql<MismatchRow>`
        select id, type, missing_from, internal_reference, gateway_reference,
          internal_amount::text as internal_amount, gateway_amount::text as gateway_amount,
          currency, internal_status, gateway_status, reason, investigation_status,
          resolution_notes, detected_at
        from payment_reconciliation_mismatches
        where run_id = ${runId}
        order by detected_at, id
        limit ${limit} offset ${offset}
      `.execute(this.db),
      this.db
        .selectFrom('payment_reconciliation_mismatches')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('run_id', '=', runId)
        .executeTakeFirst(),
    ]);
    return { rows: rows.rows, total: Number(total?.count ?? 0) };
  }

  // --- worker --------------------------------------------------------------------------------

  /** Claims one IN_PROGRESS run not locked (or locked by a crashed worker before `staleBefore`). */
  async claimRun(now: Date, staleBefore: Date, organizationId?: string) {
    const { rows } = await sql<{
      id: string;
      organization_id: string;
      period_start: string;
      period_end: string;
      attempts: number;
      currency: string;
    }>`
      update payment_reconciliation_runs
      set attempts = attempts + 1, locked_at = ${now}, executed_at = coalesce(executed_at, ${now})
      where id = (
        select id from payment_reconciliation_runs
        where status = 'IN_PROGRESS' and (locked_at is null or locked_at < ${staleBefore})
          ${organizationId ? sql`and organization_id = ${organizationId}` : sql``}
        order by created_at, id
        for update skip locked
        limit 1
      )
      returning id, organization_id, period_start::text as period_start,
        period_end::text as period_end, attempts, currency
    `.execute(this.db);
    return rows[0];
  }

  /** Releases a run for another attempt. */
  async release(runId: string, errors: readonly string[]) {
    await this.db
      .updateTable('payment_reconciliation_runs')
      .set({ locked_at: null, errors: JSON.stringify(errors) })
      .where('id', '=', runId)
      .where('status', '=', 'IN_PROGRESS')
      .execute();
  }

  /** UTC bounds of the period's calendar days in `timeZone`: [from, to). */
  async periodBounds(start: string, end: string, timeZone: string) {
    const { rows } = await sql<{ from: Date; to: Date }>`
      select ((${start}::date)::timestamp at time zone ${timeZone}) as "from",
        (((${end}::date) + 1)::timestamp at time zone ${timeZone}) as "to"
    `.execute(this.db);
    const row = rows[0];
    if (!row) throw new Error('period bounds not computed');
    return row;
  }

  /**
   * Our payments to compare: the organization's gateway payments created or paid in the period,
   * those the gateway listing names, and every kept registration fee of the same students (for
   * duplicate detection).
   */
  async internalPayments(input: {
    organizationId: string;
    provider: string;
    from: Date;
    to: Date;
    orderIds: readonly string[];
    paymentIds: readonly string[];
  }): Promise<InternalPaymentRow[]> {
    const orderIds = input.orderIds.length > 0 ? input.orderIds : [''];
    const paymentIds = input.paymentIds.length > 0 ? input.paymentIds : [''];
    const { rows } = await sql<InternalPaymentRow>`
      with period as (
        select p.id from payments p
        where p.organization_id = ${input.organizationId} and p.provider = ${input.provider}
          and ((p.created_at >= ${input.from} and p.created_at < ${input.to})
            or (p.paid_at >= ${input.from} and p.paid_at < ${input.to}))
      ),
      named as (
        select p.id from payments p
        where p.organization_id = ${input.organizationId} and p.provider = ${input.provider}
          and (p.provider_order_id = any(${orderIds}::text[])
            or p.provider_payment_id = any(${paymentIds}::text[]))
      ),
      fees as (
        select f.id from payments f
        where f.organization_id = ${input.organizationId} and f.purpose = 'REGISTRATION_FEE'
          and f.status in ('SUCCEEDED', 'PARTIALLY_REFUNDED')
          and f.student_id in (
            select p.student_id from payments p where p.id in (select id from period))
      )
      select p.id, p.student_id, p.purpose, p.status, p.amount::text as amount,
        p.amount_refunded::text as amount_refunded, p.currency, p.provider_order_id,
        p.provider_payment_id, p.id in (select id from period) as in_period
      from payments p
      where p.id in (select id from period union select id from named union select id from fees)
      order by p.created_at, p.id
    `.execute(this.db);
    return rows;
  }

  /** Gateway references that belong to payments of other organizations (ignored by this run). */
  async foreignReferences(
    organizationId: string,
    provider: string,
    orderIds: readonly string[],
    paymentIds: readonly string[],
  ): Promise<Set<string>> {
    if (orderIds.length === 0 && paymentIds.length === 0) return new Set();
    const { rows } = await sql<{ ref: string }>`
      select provider_order_id as ref from payments
      where organization_id <> ${organizationId} and provider = ${provider}
        and provider_order_id = any(${orderIds.length > 0 ? orderIds : ['']}::text[])
      union
      select provider_payment_id as ref from payments
      where organization_id <> ${organizationId} and provider = ${provider}
        and provider_payment_id = any(${paymentIds.length > 0 ? paymentIds : ['']}::text[])
    `.execute(this.db);
    return new Set(rows.map((row) => row.ref));
  }

  async replaceMismatches(
    runId: string,
    organizationId: string,
    mismatches: readonly {
      payment_id: string | null;
      type: MismatchType;
      missing_from: 'INTERNAL' | 'GATEWAY' | null;
      internal_reference: string | null;
      gateway_reference: string | null;
      internal_amount: string | null;
      gateway_amount: string | null;
      currency: string | null;
      internal_status: string | null;
      gateway_status: string | null;
      reason: string;
      detected_at: Date;
    }[],
  ) {
    await this.db
      .deleteFrom('payment_reconciliation_mismatches')
      .where('run_id', '=', runId)
      .execute();
    if (mismatches.length === 0) return;
    await this.db
      .insertInto('payment_reconciliation_mismatches')
      .values(
        mismatches.map((item) => ({
          ...item,
          run_id: runId,
          organization_id: organizationId,
        })),
      )
      .execute();
  }

  async finish(
    runId: string,
    values: {
      status: ReconciliationRunStatus;
      processed: number;
      matched: number;
      mismatched: number;
      missing: number;
      discrepancy: string;
      currency: string;
      errors: readonly string[];
      warnings: readonly string[];
      completedAt: Date;
    },
  ) {
    await this.db
      .updateTable('payment_reconciliation_runs')
      .set({
        status: values.status,
        processed_count: values.processed,
        matched_count: values.matched,
        mismatched_count: values.mismatched,
        missing_count: values.missing,
        discrepancy_amount: values.discrepancy,
        currency: values.currency,
        errors: JSON.stringify(values.errors),
        warnings: JSON.stringify(values.warnings),
        locked_at: null,
        completed_at: values.completedAt,
      })
      .where('id', '=', runId)
      .execute();
  }
}
