import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';
import type { ReportingPeriod } from '../admin-dashboard/index.js';

import {
  COLLECTED_STATUSES,
  FAILED_STATUSES,
  PENDING_STATUSES,
  type PurposeFilter,
  type TrendPeriod,
  UNKNOWN_METHOD,
} from './organization-revenue.rules.js';

/**
 * Read-only revenue aggregates (ADR 0016). Every query starts from {@link scoped}: the caller's
 * organization's payments in one currency, narrowed by the dashboard filters. Plain SQL with bound
 * parameters (ADRs 0007, 0012): `payments`, `payment_transactions`, `student_profiles` belong to
 * other modules. `numeric` sums stay in PostgreSQL and come back as 2-place decimal strings.
 *
 * Dates: a payment's **transaction date** is `paid_at` when collected, otherwise `created_at`
 * (`coalesce(paid_at, created_at)`, which matches the status because collected payments always
 * have `paid_at`). Refunds are dated by their own successful REFUND transaction (`occurred_at`).
 * Calendar days are in the organization's time zone.
 */
type Count = string;
type Money = string;

export interface RevenueScope {
  readonly organizationId: string;
  readonly currency: string;
  readonly purpose: PurposeFilter;
  readonly schoolId?: string | undefined;
  readonly categoryId?: string | undefined;
  readonly method?: string | undefined;
}

export interface Window {
  readonly range: ReportingPeriod;
  readonly timeZone: string;
}

/** Grouping of an aggregate. Dates group by the event date given (`txn_at` or a refund's). */
export type GroupBy =
  | { readonly kind: 'none' }
  | { readonly kind: 'school' }
  | { readonly kind: 'category' }
  | { readonly kind: 'method' }
  | { readonly kind: 'status' }
  | { readonly kind: 'bucket'; readonly period: TrendPeriod };

const total = (expression: RawBuilder<unknown>) =>
  sql<Money>`coalesce(sum(${expression}), 0)::numeric(14, 2)::text`;

function startOfDay(day: string, timeZone: string): RawBuilder<Date> {
  return sql<Date>`((${day}::date)::timestamp at time zone ${timeZone})`;
}

function endOfDay(day: string, timeZone: string): RawBuilder<Date> {
  return sql<Date>`(((${day}::date) + 1)::timestamp at time zone ${timeZone})`;
}

function within(column: RawBuilder<unknown>, { range, timeZone }: Window): RawBuilder<boolean> {
  return sql<boolean>`${column} >= ${startOfDay(range.from, timeZone)}
    and ${column} < ${endOfDay(range.to, timeZone)}`;
}

function groupKey(group: GroupBy, eventAt: RawBuilder<unknown>, timeZone: string) {
  switch (group.kind) {
    case 'none':
      return sql<string>`''`;
    case 'school':
      return sql<string>`coalesce(s.school_id::text, '')`;
    case 'category':
      return sql<string>`coalesce(s.category_id::text, '')`;
    case 'method':
      return sql<string>`s.method`;
    case 'status':
      return sql<string>`s.status`;
    case 'bucket':
      return sql<string>`date_trunc(${group.period}, (${eventAt} at time zone ${timeZone}))::date::text`;
  }
}

const inList = (column: RawBuilder<unknown>, values: readonly string[]) =>
  sql<boolean>`${column} = any(${[...values]}::text[])`;

/** The organization's payments in scope, one row each, with the facts every widget needs. */
function scoped(scope: RevenueScope) {
  const purpose =
    scope.purpose === 'ALL' ? sql<boolean>`true` : sql<boolean>`p.purpose = ${scope.purpose}`;
  const school =
    scope.schoolId === undefined
      ? sql<boolean>`true`
      : sql<boolean>`p.school_id = ${scope.schoolId}`;
  const category =
    scope.categoryId === undefined
      ? sql<boolean>`true`
      : scope.categoryId === 'UNASSIGNED'
        ? sql<boolean>`sp.category_id is null`
        : sql<boolean>`sp.category_id = ${scope.categoryId}`;
  const method =
    scope.method === undefined
      ? sql<boolean>`true`
      : sql<boolean>`coalesce(lower(ch.method), ${UNKNOWN_METHOD}) = ${scope.method}`;
  return sql`
    scoped as (
      select p.id, p.currency, p.amount, p.amount_refunded, p.status, p.purpose, p.school_id,
        p.student_id, p.provider_order_id, p.created_at, p.paid_at,
        coalesce(p.paid_at, p.created_at) as txn_at,
        sp.category_id, sp.full_name,
        coalesce(lower(ch.method), ${UNKNOWN_METHOD}) as method,
        ch.provider_transaction_id
      from payments p
      join student_profiles sp on sp.user_id = p.student_id
      left join lateral (
        -- The charge that represents the payment: the successful one, else the latest attempt.
        select t.method, t.provider_transaction_id
        from payment_transactions t
        where t.payment_id = p.id and t.type = 'CHARGE'
        order by (t.status = 'SUCCEEDED') desc, t.occurred_at desc, t.id desc
        limit 1
      ) ch on true
      where p.organization_id = ${scope.organizationId}
        and p.currency = ${scope.currency}
        and ${purpose} and ${school} and ${category} and ${method}
    )
  `;
}

export interface PaymentAggregateRow {
  key: string;
  payment_count: Count;
  gross: Money;
  collected_count: Count;
  pending_amount: Money;
  pending_count: Count;
  failed_amount: Money;
  failed_count: Count;
  /** Sum of `amount` (any status) and `amount_refunded`, for the status widget. */
  amount: Money;
  refunded_amount: Money;
}

export interface RefundAggregateRow {
  key: string;
  refunds: Money;
  refund_count: Count;
}

export class OrganizationRevenueRepository {
  constructor(private readonly db: DbExecutor) {}

  /** Payments by transaction date in the window, grouped. */
  async payments(scope: RevenueScope, window: Window, group: GroupBy) {
    const key = groupKey(group, sql`s.txn_at`, window.timeZone);
    const collected = inList(sql`s.status`, COLLECTED_STATUSES);
    const pending = inList(sql`s.status`, PENDING_STATUSES);
    const failed = inList(sql`s.status`, FAILED_STATUSES);
    const result = await sql<PaymentAggregateRow>`
      with ${scoped(scope)}
      select ${key} as key,
        count(*)::text as payment_count,
        ${total(sql`s.amount) filter (where ${collected}`)} as gross,
        (count(*) filter (where ${collected}))::text as collected_count,
        ${total(sql`s.amount) filter (where ${pending}`)} as pending_amount,
        (count(*) filter (where ${pending}))::text as pending_count,
        ${total(sql`s.amount) filter (where ${failed}`)} as failed_amount,
        (count(*) filter (where ${failed}))::text as failed_count,
        ${total(sql`s.amount`)} as amount,
        ${total(sql`s.amount_refunded`)} as refunded_amount
      from scoped s
      where ${within(sql`s.txn_at`, window)}
      group by 1
    `.execute(this.db);
    return result.rows;
  }

  /** Successful refunds by refund date in the window, grouped by the refunded payment. */
  async refunds(scope: RevenueScope, window: Window, group: GroupBy) {
    const key = groupKey(group, sql`t.occurred_at`, window.timeZone);
    const result = await sql<RefundAggregateRow>`
      with ${scoped(scope)}
      select ${key} as key,
        ${total(sql`t.amount`)} as refunds,
        count(*)::text as refund_count
      from payment_transactions t
      join scoped s on s.id = t.payment_id
      where t.type = 'REFUND' and t.status = 'SUCCEEDED' and t.currency = s.currency
        and ${within(sql`t.occurred_at`, window)}
      group by 1
    `.execute(this.db);
    return result.rows;
  }

  /** Payments in the window whose refunded amount exceeds their recorded successful refunds. */
  async undatedRefunds(scope: RevenueScope, window: Window) {
    const result = await sql<{ count: Count; amount: Money }>`
      with ${scoped(scope)}
      select count(*)::text as count,
        ${total(sql`s.amount_refunded - coalesce(r.recorded, 0)`)} as amount
      from scoped s
      left join lateral (
        select sum(t.amount) as recorded from payment_transactions t
        where t.payment_id = s.id and t.type = 'REFUND' and t.status = 'SUCCEEDED'
      ) r on true
      where s.amount_refunded > coalesce(r.recorded, 0) and ${within(sql`s.txn_at`, window)}
    `.execute(this.db);
    return result.rows[0] ?? { count: '0', amount: '0.00' };
  }

  async transactions(
    scope: RevenueScope,
    window: Window,
    options: {
      status?: string | undefined;
      orderBy: readonly { column: string; direction: 'asc' | 'desc' }[];
      limit: number;
      offset: number;
    },
  ) {
    const status =
      options.status === undefined
        ? sql<boolean>`true`
        : sql<boolean>`s.status = ${options.status}`;
    const collected = inList(sql`s.status`, COLLECTED_STATUSES);
    const orderBy = sql.join(
      [
        ...options.orderBy.map(
          ({ column, direction }) =>
            sql`${sql.ref(column)} ${direction === 'desc' ? sql`desc nulls last` : sql`asc nulls last`}`,
        ),
        sql`s.id asc`,
      ],
      sql`, `,
    );
    const rows = await sql<{
      id: string;
      provider_transaction_id: string | null;
      provider_order_id: string | null;
      student_id: string;
      full_name: string;
      school_id: string | null;
      school_name: string | null;
      category_id: string | null;
      category_name: string | null;
      purpose: 'REGISTRATION_FEE' | 'EXAM_FEE';
      method: string;
      currency: string;
      amount: Money;
      amount_refunded: Money;
      status: string;
      txn_at: Date;
      created_at: Date;
      paid_at: Date | null;
      last_refund_at: Date | null;
    }>`
      with ${scoped(scope)}
      select s.id, s.provider_transaction_id, s.provider_order_id, s.student_id, s.full_name,
        s.school_id, sc.name as school_name, s.category_id, c.name as category_name,
        s.purpose, s.method, s.currency, s.amount::text as amount,
        s.amount_refunded::text as amount_refunded, s.status, s.txn_at, s.created_at, s.paid_at,
        r.last_refund_at
      from scoped s
      left join schools sc on sc.id = s.school_id
      left join student_categories c on c.id = s.category_id
      left join lateral (
        select max(t.occurred_at) as last_refund_at from payment_transactions t
        where t.payment_id = s.id and t.type = 'REFUND' and t.status = 'SUCCEEDED'
      ) r on true
      where ${within(sql`s.txn_at`, window)} and ${status}
      order by ${orderBy}
      limit ${options.limit} offset ${options.offset}
    `.execute(this.db);
    const totals = await sql<{
      count: Count;
      amount: Money;
      paid_amount: Money;
      refunded_amount: Money;
    }>`
      with ${scoped(scope)}
      select count(*)::text as count,
        ${total(sql`s.amount`)} as amount,
        ${total(sql`s.amount) filter (where ${collected}`)} as paid_amount,
        ${total(sql`s.amount_refunded`)} as refunded_amount
      from scoped s
      where ${within(sql`s.txn_at`, window)} and ${status}
    `.execute(this.db);
    return {
      rows: rows.rows,
      totals: totals.rows[0] ?? {
        count: '0',
        amount: '0.00',
        paid_amount: '0.00',
        refunded_amount: '0.00',
      },
    };
  }

  // --- options and filter checks ---------------------------------------------------------------

  async schools(organizationId: string) {
    return sql<{ id: string; name: string; is_active: boolean }>`
      select id, name, is_active from schools where organization_id = ${organizationId}
      order by name, id
    `
      .execute(this.db)
      .then((result) => result.rows);
  }

  async categories(organizationId: string) {
    return sql<{ id: string; name: string; is_active: boolean }>`
      select id, name, is_active from student_categories where organization_id = ${organizationId}
      order by priority, name, id
    `
      .execute(this.db)
      .then((result) => result.rows);
  }

  /** Currencies used by the organization's payments, most used first. */
  async currencies(organizationId: string) {
    const result = await sql<{ currency: string }>`
      select currency from payments where organization_id = ${organizationId}
      group by currency order by count(*) desc, currency
    `.execute(this.db);
    return result.rows.map((row) => row.currency);
  }

  async methods(organizationId: string) {
    const result = await sql<{ method: string }>`
      select distinct coalesce(lower(t.method), ${UNKNOWN_METHOD}) as method
      from payment_transactions t
      join payments p on p.id = t.payment_id
      where p.organization_id = ${organizationId} and t.type = 'CHARGE'
      order by 1
    `.execute(this.db);
    return result.rows.map((row) => row.method);
  }

  async schoolExists(organizationId: string, schoolId: string): Promise<boolean> {
    const result = await sql`
      select 1 from schools where id = ${schoolId} and organization_id = ${organizationId}
    `.execute(this.db);
    return result.rows.length > 0;
  }

  async categoryExists(organizationId: string, categoryId: string): Promise<boolean> {
    const result = await sql`
      select 1 from student_categories where id = ${categoryId} and organization_id = ${organizationId}
    `.execute(this.db);
    return result.rows.length > 0;
  }
}
