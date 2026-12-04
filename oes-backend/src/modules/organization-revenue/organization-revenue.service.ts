import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { MAX_PERIOD_DAYS, type ReportingPeriod, resolvePeriod } from '../admin-dashboard/index.js';
import { todayInTimeZone } from '../auth/index.js';

import {
  type GroupBy,
  OrganizationRevenueRepository,
  type PaymentAggregateRow,
  type RefundAggregateRow,
  type RevenueScope,
  type Window,
} from './organization-revenue.repository.js';
import {
  addMoney,
  bucketsFor,
  DEFAULT_PURPOSE,
  defaultPeriod,
  money,
  PAYMENT_STATUSES,
  type PaymentStatus,
  PURPOSE_FILTERS,
  STATUS_GROUPS,
  statusGroup,
  subtractMoney,
  TREND_PERIODS,
  unavailable,
} from './organization-revenue.rules.js';
import type {
  BySchoolQuery,
  RevenueFilterQuery,
  TransactionsQuery,
  TrendsQuery,
} from './organization-revenue.schemas.js';

export interface OrganizationRevenueDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly timeZone: string;
  readonly now?: () => Date;
}

/** Currency used when the organization has no payment yet. To confirm. */
export const FALLBACK_CURRENCY = 'INR';

const ZERO_PAYMENTS: Omit<PaymentAggregateRow, 'key'> = {
  payment_count: '0',
  gross: '0.00',
  collected_count: '0',
  pending_amount: '0.00',
  pending_count: '0',
  failed_amount: '0.00',
  failed_count: '0',
  amount: '0.00',
  refunded_amount: '0.00',
};
const ZERO_REFUNDS: Omit<RefundAggregateRow, 'key'> = { refunds: '0.00', refund_count: '0' };

function byKey<T extends { key: string }>(rows: readonly T[]): Map<string, T> {
  return new Map(rows.map((row) => [row.key, row]));
}

interface Reference {
  id: string;
  name: string;
  isActive: boolean;
}

type Breakdown = ReturnType<typeof breakdown>;

/** The figures every breakdown row carries (amounts as 2-place strings, counts as numbers). */
function breakdown(
  payments: Omit<PaymentAggregateRow, 'key'> = ZERO_PAYMENTS,
  refunds: Omit<RefundAggregateRow, 'key'> = ZERO_REFUNDS,
) {
  const gross = money(payments.gross);
  const refundTotal = money(refunds.refunds);
  return {
    gross,
    collectedCount: Number(payments.collected_count),
    refunds: refundTotal,
    refundCount: Number(refunds.refund_count),
    net: subtractMoney(gross, refundTotal),
    pendingAmount: money(payments.pending_amount),
    pendingCount: Number(payments.pending_count),
    failedAmount: money(payments.failed_amount),
    failedCount: Number(payments.failed_count),
  };
}

/**
 * Organization Admin revenue dashboard (ADR 0016). Every call is bounded by the organization in
 * the session; filters naming a school or category are checked against it. Figures are computed
 * from `payments` and `payment_transactions` only; tax, discount, settlement and other data the
 * platform does not record are reported as unavailable, never as zero.
 */
export class OrganizationRevenueService {
  private readonly now: () => Date;

  constructor(private readonly deps: OrganizationRevenueDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private repository() {
    return new OrganizationRevenueRepository(this.deps.db);
  }

  async options(principal: Principal) {
    const { organizationId } = this.organization(principal);
    const repository = this.repository();
    const [schools, categories, currencies, methods] = await Promise.all([
      repository.schools(organizationId),
      repository.categories(organizationId),
      repository.currencies(organizationId),
      repository.methods(organizationId),
    ]);
    const now = this.now();
    const ok = { available: true as const };
    return {
      timeZone: this.deps.timeZone,
      today: todayInTimeZone(now, this.deps.timeZone),
      defaultPeriod: defaultPeriod(now, this.deps.timeZone),
      maxRangeDays: MAX_PERIOD_DAYS,
      defaultCurrency: currencies[0] ?? FALLBACK_CURRENCY,
      currencies: currencies.length > 0 ? currencies : [FALLBACK_CURRENCY],
      purposes: [...PURPOSE_FILTERS],
      defaultPurpose: DEFAULT_PURPOSE,
      statuses: [...PAYMENT_STATUSES],
      methods,
      trendPeriods: [...TREND_PERIODS],
      schools: schools.map((row) => ({ id: row.id, name: row.name, isActive: row.is_active })),
      categories: categories.map((row) => ({
        id: row.id,
        name: row.name,
        isActive: row.is_active,
      })),
      widgets: {
        summary: ok,
        trends: ok,
        bySchool: ok,
        byCategory: ok,
        paymentModes: ok,
        paymentStatus: ok,
        transactions: ok,
        taxes: unavailable('NO_TAX_DATA'),
        discounts: unavailable('NO_DISCOUNT_DATA'),
        reconciliation: unavailable('NO_SETTLEMENT_DATA'),
      },
      filters: {
        examCycle: unavailable('NO_EXAM_CYCLES'),
        paymentMode: unavailable('NO_OFFLINE_PAYMENTS'),
        payerType: unavailable('NO_SPONSOR_DATA'),
      },
    };
  }

  async summary(principal: Principal, query: RevenueFilterQuery) {
    const { scope, window, context } = await this.resolve(principal, query);
    const repository = this.repository();
    const none: GroupBy = { kind: 'none' };
    const [payments, refunds, undated] = await Promise.all([
      repository.payments(scope, window, none),
      repository.refunds(scope, window, none),
      repository.undatedRefunds(scope, window),
    ]);
    const figures = breakdown(payments[0], refunds[0]);
    return {
      ...context,
      gross: figures.gross,
      collectedCount: figures.collectedCount,
      refunds: figures.refunds,
      refundCount: figures.refundCount,
      net: figures.net,
      taxes: unavailable('NO_TAX_DATA'),
      undatedRefunds: { count: Number(undated.count), amount: money(undated.amount) },
    };
  }

  async trends(principal: Principal, query: TrendsQuery) {
    const { scope, window, context } = await this.resolve(principal, query);
    const group: GroupBy = { kind: 'bucket', period: query.period };
    const repository = this.repository();
    const [payments, refunds] = await Promise.all([
      repository.payments(scope, window, group),
      repository.refunds(scope, window, group),
    ]);
    const paymentsByKey = byKey(payments);
    const refundsByKey = byKey(refunds);
    return {
      ...context,
      groupBy: query.period,
      examCycle: unavailable('NO_EXAM_CYCLES'),
      points: bucketsFor(window.range, query.period).map((bucket) => {
        const figures = breakdown(paymentsByKey.get(bucket.key), refundsByKey.get(bucket.key));
        return {
          ...bucket,
          gross: figures.gross,
          collectedCount: figures.collectedCount,
          refunds: figures.refunds,
          refundCount: figures.refundCount,
          net: figures.net,
        };
      }),
    };
  }

  async bySchool(principal: Principal, query: BySchoolQuery) {
    const { scope, window, context, organizationId } = await this.resolve(principal, query);
    const repository = this.repository();
    const group: GroupBy = { kind: 'school' };
    const [schools, payments, refunds] = await Promise.all([
      repository.schools(organizationId),
      repository.payments(scope, window, group),
      repository.refunds(scope, window, group),
    ]);
    const paymentsByKey = byKey(payments);
    const refundsByKey = byKey(refunds);
    const listed = scope.schoolId ? schools.filter((row) => row.id === scope.schoolId) : schools;
    const items: ({ school: Reference | null } & Breakdown)[] = listed.map((row) => ({
      school: { id: row.id, name: row.name, isActive: row.is_active },
      ...breakdown(paymentsByKey.get(row.id), refundsByKey.get(row.id)),
    }));
    // Payments without a school (students who typed a school name), when there are any.
    if (!scope.schoolId && (paymentsByKey.has('') || refundsByKey.has(''))) {
      items.push({ school: null, ...breakdown(paymentsByKey.get(''), refundsByKey.get('')) });
    }
    const sort = query.sort;
    items.sort((a, b) => {
      for (const { field, direction } of sort) {
        const order = direction === 'desc' ? -1 : 1;
        const compared =
          field === 'name'
            ? (a.school?.name ?? '￿').localeCompare(b.school?.name ?? '￿')
            : field === 'collectedCount'
              ? a.collectedCount - b.collectedCount
              : Number(a[field]) - Number(b[field]);
        if (compared !== 0) return compared * order;
      }
      return (a.school?.name ?? '￿').localeCompare(b.school?.name ?? '￿');
    });
    return { ...context, items };
  }

  async byCategory(principal: Principal, query: RevenueFilterQuery) {
    const { scope, window, context, organizationId } = await this.resolve(principal, query);
    const repository = this.repository();
    const group: GroupBy = { kind: 'category' };
    const [categories, payments, refunds] = await Promise.all([
      repository.categories(organizationId),
      repository.payments(scope, window, group),
      repository.refunds(scope, window, group),
    ]);
    const paymentsByKey = byKey(payments);
    const refundsByKey = byKey(refunds);
    const listed =
      scope.categoryId === undefined
        ? categories
        : categories.filter((row) => row.id === scope.categoryId);
    const items: ({ category: Reference | null; paymentCount: number } & Breakdown)[] = listed.map(
      (row) => ({
        category: { id: row.id, name: row.name, isActive: row.is_active },
        paymentCount: Number(paymentsByKey.get(row.id)?.payment_count ?? 0),
        ...breakdown(paymentsByKey.get(row.id), refundsByKey.get(row.id)),
      }),
    );
    if (
      scope.categoryId === 'UNASSIGNED' ||
      (scope.categoryId === undefined && (paymentsByKey.has('') || refundsByKey.has('')))
    ) {
      items.push({
        category: null,
        paymentCount: Number(paymentsByKey.get('')?.payment_count ?? 0),
        ...breakdown(paymentsByKey.get(''), refundsByKey.get('')),
      });
    }
    return { ...context, discounts: unavailable('NO_DISCOUNT_DATA'), items };
  }

  async byPaymentMode(principal: Principal, query: RevenueFilterQuery) {
    const { scope, window, context } = await this.resolve(principal, query);
    const repository = this.repository();
    const [methodPayments, methodRefunds, totalPayments, totalRefunds] = await Promise.all([
      repository.payments(scope, window, { kind: 'method' }),
      repository.refunds(scope, window, { kind: 'method' }),
      repository.payments(scope, window, { kind: 'none' }),
      repository.refunds(scope, window, { kind: 'none' }),
    ]);
    const refundsByKey = byKey(methodRefunds);
    const keys = [...new Set([...methodPayments.map((row) => row.key), ...refundsByKey.keys()])];
    const paymentsByKey = byKey(methodPayments);
    const methods = keys
      .map((method) => ({
        method,
        paymentCount: Number(paymentsByKey.get(method)?.payment_count ?? 0),
        ...breakdown(paymentsByKey.get(method), refundsByKey.get(method)),
      }))
      .sort((a, b) => Number(b.gross) - Number(a.gross) || a.method.localeCompare(b.method));
    // Every recorded payment is an online gateway payment made by the student (no offline mode
    // or sponsoring school exists in the data model), so ONLINE and INDIVIDUAL are the totals.
    const all = {
      paymentCount: Number(totalPayments[0]?.payment_count ?? 0),
      ...breakdown(totalPayments[0], totalRefunds[0]),
    };
    return {
      ...context,
      modes: { ONLINE: all, OFFLINE: unavailable('NO_OFFLINE_PAYMENTS') },
      payerTypes: { INDIVIDUAL: all, SCHOOL_SPONSORED: unavailable('NO_SPONSOR_DATA') },
      methods,
    };
  }

  async paymentStatus(principal: Principal, query: RevenueFilterQuery) {
    const { scope, window, context } = await this.resolve(principal, query);
    const rows = byKey(await this.repository().payments(scope, window, { kind: 'status' }));
    const statuses = PAYMENT_STATUSES.map((status) => {
      const row = rows.get(status);
      return {
        status,
        group: statusGroup(status),
        count: Number(row?.payment_count ?? 0),
        amount: money(row?.amount),
        refundedAmount: money(row?.refunded_amount),
      };
    });
    const groups = STATUS_GROUPS.map((group) => {
      const members = statuses.filter((item) => item.group === group);
      return {
        group,
        count: members.reduce((sum, item) => sum + item.count, 0),
        amount: addMoney(...members.map((item) => item.amount)),
      };
    });
    return { ...context, statuses, groups, reversals: unavailable('NO_REVERSAL_DATA') };
  }

  async discounts(principal: Principal, query: RevenueFilterQuery) {
    const { context } = await this.resolve(principal, query);
    return {
      ...context,
      discounts: unavailable('NO_DISCOUNT_DATA'),
      coupons: unavailable('NO_DISCOUNT_DATA'),
    };
  }

  async transactions(principal: Principal, query: TransactionsQuery) {
    const { scope, window, context, organizationId } = await this.resolve(principal, query);
    const columns: Record<TransactionsQuery['sort'][number]['field'], string> = {
      transactionDate: 's.txn_at',
      amount: 's.amount',
      status: 's.status',
      studentName: 's.full_name',
      schoolName: 'sc.name',
    };
    const { limit, offset } = toLimitOffset(query);
    const { rows, totals } = await this.repository().transactions(scope, window, {
      status: query.status,
      orderBy: query.sort.map(({ field, direction }) => ({ column: columns[field], direction })),
      limit,
      offset,
    });
    const items = rows.map((row) => {
      const status = row.status as PaymentStatus;
      const group = statusGroup(status);
      const paidAmount = group === 'COLLECTED' ? money(row.amount) : '0.00';
      return {
        paymentId: row.id,
        gatewayTransactionId: row.provider_transaction_id,
        gatewayOrderId: row.provider_order_id,
        student: { id: row.student_id, name: row.full_name },
        school:
          row.school_id && row.school_name ? { id: row.school_id, name: row.school_name } : null,
        category:
          row.category_id && row.category_name
            ? { id: row.category_id, name: row.category_name }
            : null,
        purpose: row.purpose,
        payerType: 'INDIVIDUAL' as const,
        paymentMode: 'ONLINE' as const,
        method: row.method,
        currency: row.currency,
        amount: money(row.amount),
        discount: null,
        tax: null,
        paidAmount,
        refundedAmount: money(row.amount_refunded),
        netAmount: subtractMoney(paidAmount, money(row.amount_refunded)),
        status,
        statusGroup: group,
        transactionDate: row.txn_at.toISOString(),
        createdAt: row.created_at.toISOString(),
        paidAt: row.paid_at?.toISOString() ?? null,
        lastRefundAt: row.last_refund_at?.toISOString() ?? null,
        settlementDate: null,
      };
    });
    const count = Number(totals.count);
    await this.deps.audit.record({
      action: 'organization-revenue.transactions.viewed',
      outcome: 'success',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'payment', id: null },
      tenant: { organizationId },
      metadata: {
        period: window.range,
        currency: scope.currency,
        purpose: scope.purpose,
        schoolId: scope.schoolId ?? null,
        categoryId: scope.categoryId ?? null,
        method: scope.method ?? null,
        status: query.status ?? null,
        page: query.page,
        returned: items.length,
        total: count,
      },
    });
    return {
      ...context,
      items,
      page: buildPageMeta(query, count),
      totals: {
        count,
        amount: money(totals.amount),
        paidAmount: money(totals.paid_amount),
        refundedAmount: money(totals.refunded_amount),
        netAmount: subtractMoney(money(totals.paid_amount), money(totals.refunded_amount)),
      },
    };
  }

  async reconciliation(principal: Principal, query: RevenueFilterQuery) {
    const { scope, window, context } = await this.resolve(principal, query);
    const repository = this.repository();
    const none: GroupBy = { kind: 'none' };
    const [payments, refunds] = await Promise.all([
      repository.payments(scope, window, none),
      repository.refunds(scope, window, none),
    ]);
    const figures = breakdown(payments[0], refunds[0]);
    return {
      ...context,
      status: 'NOT_AVAILABLE' as const,
      reconciliation: unavailable('NO_SETTLEMENT_DATA'),
      internal: {
        successfulCount: figures.collectedCount,
        collectedAmount: figures.gross,
        refundCount: figures.refundCount,
        refundAmount: figures.refunds,
      },
      gateway: null,
    };
  }

  // --- helpers ---------------------------------------------------------------------------------

  /** Organization Admins act at organization level; a school-scoped session never gets here. */
  private organization(principal: Principal) {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return { organizationId: tenant.organizationId };
  }

  private async resolve(principal: Principal, query: RevenueFilterQuery) {
    const { organizationId } = this.organization(principal);
    const repository = this.repository();
    const now = this.now();
    const range: ReportingPeriod =
      query.from === undefined && query.to === undefined
        ? defaultPeriod(now, this.deps.timeZone)
        : resolvePeriod(query, now, this.deps.timeZone);

    const [schoolOk, categoryOk, currencies] = await Promise.all([
      query.schoolId ? repository.schoolExists(organizationId, query.schoolId) : true,
      query.categoryId && query.categoryId !== 'UNASSIGNED'
        ? repository.categoryExists(organizationId, query.categoryId)
        : true,
      query.currency ? [] : repository.currencies(organizationId),
    ]);
    // A school or category of another organization looks exactly like one that does not exist.
    const issues = [
      ...(schoolOk ? [] : [{ field: 'schoolId', issue: 'no such school in your organization' }]),
      ...(categoryOk
        ? []
        : [{ field: 'categoryId', issue: 'no such category in your organization' }]),
    ];
    if (issues.length > 0) throw AppError.validation(issues);

    const scope: RevenueScope = {
      organizationId,
      currency: query.currency ?? currencies[0] ?? FALLBACK_CURRENCY,
      purpose: query.purpose,
      schoolId: query.schoolId,
      categoryId: query.categoryId,
      method: query.method,
    };
    const window: Window = { range, timeZone: this.deps.timeZone };
    const context = {
      currency: scope.currency,
      period: range,
      purpose: scope.purpose,
      timeZone: this.deps.timeZone,
    };
    return { scope, window, context, organizationId };
  }
}
