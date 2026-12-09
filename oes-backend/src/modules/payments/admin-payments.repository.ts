import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { PaymentEventSource, PaymentRowStatus } from './payments.tables.js';

import './payments.tables.js';

/**
 * Data access for Organization Admin payment management, refunds and the revenue report. Every
 * query is bounded by the organization; calendar days are in the given time zone.
 */

export interface PaymentFilters {
  readonly organizationId: string;
  readonly statuses?: readonly PaymentRowStatus[];
  readonly examCycleId?: string;
  readonly studentPattern?: string;
  readonly studentId?: string;
  readonly from?: string;
  readonly to?: string;
  readonly timeZone: string;
}

export interface PaymentRow {
  id: string;
  organization_id: string;
  student_id: string;
  student_name: string | null;
  purpose: 'REGISTRATION_FEE' | 'EXAM_FEE';
  exam_registration_id: string | null;
  amount: string;
  amount_refunded: string;
  pending_refunds: string;
  currency: string;
  status: PaymentRowStatus;
  provider: string;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  gateway_transaction_id: string | null;
  failure_code: string | null;
  failure_message: string | null;
  exam_cycle_id: string | null;
  receipt_number: string | null;
  retry_of_payment_id: string | null;
  paid_at: Date | null;
  created_at: Date;
  has_success: boolean;
}

export interface RefundRow {
  id: string;
  organization_id: string;
  payment_id: string;
  amount: string;
  currency: string;
  reason: string;
  status: 'PENDING' | 'SUCCESS' | 'FAILED';
  provider_refund_id: string | null;
  idempotency_key: string;
  failure_reason: string | null;
  requested_by: string | null;
  requested_by_name: string | null;
  requested_at: Date;
  completed_at: Date | null;
}

export interface LockedPayment {
  id: string;
  organization_id: string;
  amount: string;
  amount_refunded: string;
  currency: string;
  status: PaymentRowStatus;
  provider: string;
  provider_payment_id: string | null;
}

function startOfDay(day: string, timeZone: string): RawBuilder<Date> {
  return sql<Date>`((${day}::date)::timestamp at time zone ${timeZone})`;
}

function endOfDay(day: string, timeZone: string): RawBuilder<Date> {
  return sql<Date>`(((${day}::date) + 1)::timestamp at time zone ${timeZone})`;
}

/** Columns of one payment row as the admin views read it. */
const PAYMENT_COLUMNS = sql`
  p.id, p.organization_id, p.student_id, p.purpose, p.exam_registration_id,
  p.amount::text as amount, p.amount_refunded::text as amount_refunded, p.currency, p.status,
  p.provider, p.provider_order_id, p.provider_payment_id, p.failure_code, p.failure_message,
  p.exam_cycle_id, p.receipt_number, p.retry_of_payment_id, p.paid_at, p.created_at,
  coalesce(sp.full_name, u.display_name) as student_name,
  coalesce(p.provider_payment_id, (
    select t.provider_transaction_id from payment_transactions t
    where t.payment_id = p.id and t.type = 'CHARGE' and t.provider_transaction_id is not null
    order by (t.status = 'SUCCEEDED') desc, t.occurred_at desc limit 1
  )) as gateway_transaction_id,
  coalesce((
    select sum(r.amount) from payment_refunds r where r.payment_id = p.id and r.status = 'PENDING'
  ), 0)::text as pending_refunds,
  exists (
    select 1 from payments s
    where s.organization_id = p.organization_id and s.student_id = p.student_id
      and s.purpose = p.purpose
      and s.exam_registration_id is not distinct from p.exam_registration_id
      and s.status in ('SUCCEEDED', 'PARTIALLY_REFUNDED')
  ) as has_success
`;

const PAYMENT_FROM = sql`
  from payments p
  left join student_profiles sp on sp.user_id = p.student_id
  left join users u on u.id = p.student_id
`;

export class AdminPaymentsRepository {
  constructor(private readonly db: DbExecutor) {}

  private where(filters: PaymentFilters): RawBuilder<unknown> {
    const parts: RawBuilder<unknown>[] = [sql`p.organization_id = ${filters.organizationId}`];
    if (filters.statuses) {
      parts.push(
        filters.statuses.length === 0
          ? sql`false`
          : sql`p.status in (${sql.join(filters.statuses.map((status) => sql`${status}`))})`,
      );
    }
    if (filters.examCycleId) parts.push(sql`p.exam_cycle_id = ${filters.examCycleId}`);
    if (filters.studentPattern) {
      const pattern = filters.studentPattern;
      parts.push(sql`(
        sp.full_name ilike ${pattern} or u.display_name ilike ${pattern}
        or u.email ilike ${pattern} or u.mobile ilike ${pattern}
        ${filters.studentId ? sql`or p.student_id = ${filters.studentId}` : sql``}
      )`);
    }
    const at = sql`coalesce(p.paid_at, p.created_at)`;
    if (filters.from) parts.push(sql`${at} >= ${startOfDay(filters.from, filters.timeZone)}`);
    if (filters.to) parts.push(sql`${at} < ${endOfDay(filters.to, filters.timeZone)}`);
    return sql.join(parts, sql` and `);
  }

  async list(
    filters: PaymentFilters,
    page: { limit: number; offset: number },
  ): Promise<{ rows: PaymentRow[]; total: number }> {
    const where = this.where(filters);
    const [rows, total] = await Promise.all([
      sql<PaymentRow>`
        select ${PAYMENT_COLUMNS} ${PAYMENT_FROM}
        where ${where}
        order by coalesce(p.paid_at, p.created_at) desc, p.id desc
        limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ count: string }>`select count(*)::text as count ${PAYMENT_FROM} where ${where}`.execute(
        this.db,
      ),
    ]);
    return { rows: rows.rows, total: Number(total.rows[0]?.count ?? 0) };
  }

  async find(organizationId: string, paymentId: string): Promise<PaymentRow | undefined> {
    const { rows } = await sql<PaymentRow>`
      select ${PAYMENT_COLUMNS} ${PAYMENT_FROM}
      where p.organization_id = ${organizationId} and p.id = ${paymentId}
    `.execute(this.db);
    return rows[0];
  }

  /** The student's other attempts at the same fee (same purpose, same exam registration). */
  async attempts(payment: PaymentRow): Promise<PaymentRow[]> {
    const { rows } = await sql<PaymentRow>`
      select ${PAYMENT_COLUMNS} ${PAYMENT_FROM}
      where p.organization_id = ${payment.organization_id} and p.student_id = ${payment.student_id}
        and p.purpose = ${payment.purpose}
        and p.exam_registration_id is not distinct from ${payment.exam_registration_id}
        and p.id <> ${payment.id}
      order by p.created_at, p.id
      limit 50
    `.execute(this.db);
    return rows;
  }

  async events(paymentId: string) {
    return this.db
      .selectFrom('payment_events')
      .select(['status', 'source', 'note', 'occurred_at'])
      .where('payment_id', '=', paymentId)
      .orderBy('occurred_at')
      .orderBy('id')
      .execute();
  }

  async refunds(paymentId: string): Promise<RefundRow[]> {
    const { rows } = await sql<RefundRow>`
      select r.id, r.organization_id, r.payment_id, r.amount::text as amount, r.currency, r.reason,
        r.status, r.provider_refund_id, r.idempotency_key, r.failure_reason, r.requested_by,
        coalesce(u.display_name, u.email) as requested_by_name, r.requested_at, r.completed_at
      from payment_refunds r
      left join users u on u.id = r.requested_by
      where r.payment_id = ${paymentId}
      order by r.requested_at, r.id
    `.execute(this.db);
    return rows;
  }

  async refundByKey(
    organizationId: string,
    paymentId: string,
    idempotencyKey: string,
  ): Promise<RefundRow | undefined> {
    const { rows } = await sql<RefundRow>`
      select r.id, r.organization_id, r.payment_id, r.amount::text as amount, r.currency, r.reason,
        r.status, r.provider_refund_id, r.idempotency_key, r.failure_reason, r.requested_by,
        null as requested_by_name, r.requested_at, r.completed_at
      from payment_refunds r
      where r.organization_id = ${organizationId} and r.payment_id = ${paymentId}
        and r.idempotency_key = ${idempotencyKey}
    `.execute(this.db);
    return rows[0];
  }

  async lockPayment(organizationId: string, paymentId: string): Promise<LockedPayment | undefined> {
    return this.db
      .selectFrom('payments')
      .select([
        'id',
        'organization_id',
        sql<string>`amount::text`.as('amount'),
        sql<string>`amount_refunded::text`.as('amount_refunded'),
        'currency',
        'status',
        'provider',
        'provider_payment_id',
      ])
      .where('organization_id', '=', organizationId)
      .where('id', '=', paymentId)
      .forUpdate()
      .executeTakeFirst();
  }

  async pendingRefundTotal(paymentId: string): Promise<string> {
    const row = await this.db
      .selectFrom('payment_refunds')
      .select(sql<string>`coalesce(sum(amount), 0)::text`.as('total'))
      .where('payment_id', '=', paymentId)
      .where('status', '=', 'PENDING')
      .executeTakeFirst();
    return row?.total ?? '0';
  }

  async insertRefund(values: {
    organizationId: string;
    paymentId: string;
    amount: string;
    currency: string;
    reason: string;
    idempotencyKey: string;
    requestedBy: string;
  }): Promise<{ id: string; requested_at: Date }> {
    return this.db
      .insertInto('payment_refunds')
      .values({
        organization_id: values.organizationId,
        payment_id: values.paymentId,
        amount: values.amount,
        currency: values.currency,
        reason: values.reason,
        idempotency_key: values.idempotencyKey,
        requested_by: values.requestedBy,
      })
      .returning(['id', 'requested_at'])
      .executeTakeFirstOrThrow();
  }

  async lockRefund(refundId: string) {
    return this.db
      .selectFrom('payment_refunds')
      .selectAll()
      .where('id', '=', refundId)
      .forUpdate()
      .executeTakeFirst();
  }

  async insertEvent(values: {
    paymentId: string;
    status: string;
    source: PaymentEventSource;
    note: string | null;
    actorUserId: string | null;
    at: Date;
  }): Promise<void> {
    await this.db
      .insertInto('payment_events')
      .values({
        payment_id: values.paymentId,
        status: values.status,
        source: values.source,
        note: values.note,
        actor_user_id: values.actorUserId,
        occurred_at: values.at,
      })
      .execute();
  }

  /**
   * Claims the oldest PENDING refund last touched before `before`. Touching `updated_at` (the
   * trigger sets it) is the lease: another worker skips the row until it is old again.
   */
  async claimPendingRefund(before: Date, organizationId?: string) {
    const { rows } = await sql<{
      id: string;
      organization_id: string;
      payment_id: string;
      amount: string;
      provider_refund_id: string | null;
      provider_payment_id: string | null;
    }>`
      update payment_refunds r set updated_at = now()
      from payments p
      where p.id = r.payment_id and r.id = (
        select id from payment_refunds
        where status = 'PENDING' and updated_at < ${before}
          ${organizationId ? sql`and organization_id = ${organizationId}` : sql``}
        order by updated_at, id
        for update skip locked
        limit 1
      )
      returning r.id, r.organization_id, r.payment_id, r.amount::text as amount,
        r.provider_refund_id, p.provider_payment_id
    `.execute(this.db);
    return rows[0];
  }

  /**
   * Claims one registration-fee payment still CREATED/PENDING that was created before
   * `createdBefore` and not checked since `checkedBefore` (lease on `updated_at`).
   */
  async claimStalePayment(createdBefore: Date, checkedBefore: Date, organizationId?: string) {
    const { rows } = await sql<{
      id: string;
      organization_id: string;
      status: PaymentRowStatus;
      provider_order_id: string | null;
    }>`
      update payments set updated_at = now()
      where id = (
        select id from payments
        where status in ('CREATED', 'PENDING') and purpose = 'REGISTRATION_FEE'
          and created_at < ${createdBefore} and updated_at < ${checkedBefore}
          ${organizationId ? sql`and organization_id = ${organizationId}` : sql``}
        order by updated_at, id
        for update skip locked
        limit 1
      )
      returning id, organization_id, status, provider_order_id
    `.execute(this.db);
    return rows[0];
  }

  /** CREATED/PENDING → CANCELLED. False when the payment moved on meanwhile. */
  async abandon(paymentId: string): Promise<boolean> {
    const result = await this.db
      .updateTable('payments')
      .set({
        status: 'CANCELLED',
        failure_code: 'ABANDONED',
        failure_message: 'The payment was not completed in time.',
      })
      .where('id', '=', paymentId)
      .where('status', 'in', ['CREATED', 'PENDING'])
      .executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  }

  // --- revenue report ------------------------------------------------------------------------

  async currencies(organizationId: string): Promise<string[]> {
    const { rows } = await sql<{ currency: string }>`
      select currency from payments where organization_id = ${organizationId}
      group by currency order by count(*) desc, currency limit 10
    `.execute(this.db);
    return rows.map((row) => row.currency);
  }

  async revenue(input: {
    organizationId: string;
    currency: string;
    from: string;
    to: string;
    timeZone: string;
    examCycleId?: string | undefined;
  }) {
    const start = startOfDay(input.from, input.timeZone);
    const end = endOfDay(input.to, input.timeZone);
    const cycle = input.examCycleId ? sql`and p.exam_cycle_id = ${input.examCycleId}` : sql``;
    const { rows } = await sql<{
      gross: string;
      refunded: string;
      pending: string;
      failed: string;
    }>`
      select
        (select coalesce(sum(p.amount), 0)::text from payments p
          where p.organization_id = ${input.organizationId} and p.currency = ${input.currency}
            and p.status in ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED')
            and p.paid_at >= ${start} and p.paid_at < ${end} ${cycle}) as gross,
        (select coalesce(sum(r.amount), 0)::text from payment_refunds r
          join payments p on p.id = r.payment_id
          where r.organization_id = ${input.organizationId} and r.currency = ${input.currency}
            and r.status = 'SUCCESS'
            and r.completed_at >= ${start} and r.completed_at < ${end} ${cycle}) as refunded,
        (select coalesce(sum(r.amount), 0)::text from payment_refunds r
          join payments p on p.id = r.payment_id
          where r.organization_id = ${input.organizationId} and r.currency = ${input.currency}
            and r.status = 'PENDING'
            and r.requested_at >= ${start} and r.requested_at < ${end} ${cycle}) as pending,
        (select coalesce(sum(r.amount), 0)::text from payment_refunds r
          join payments p on p.id = r.payment_id
          where r.organization_id = ${input.organizationId} and r.currency = ${input.currency}
            and r.status = 'FAILED'
            and coalesce(r.completed_at, r.requested_at) >= ${start}
            and coalesce(r.completed_at, r.requested_at) < ${end} ${cycle}) as failed
    `.execute(this.db);
    return rows[0] ?? { gross: '0', refunded: '0', pending: '0', failed: '0' };
  }
}
