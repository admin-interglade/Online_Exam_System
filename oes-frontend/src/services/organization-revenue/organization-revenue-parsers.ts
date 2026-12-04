import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
  type UnknownRecord,
} from '@/services/api/response-narrowing';
import { type ReportingPeriod } from '@/types/admin-dashboard';
import {
  type Availability,
  type Breakdown,
  type ModeRow,
  type NamedRef,
  PAYMENT_STATUSES,
  PURPOSES,
  type RevenueByCategory,
  type RevenueByPaymentMode,
  type RevenueBySchool,
  type RevenueContext,
  type RevenueDiscounts,
  type RevenueOptions,
  type RevenuePaymentStatus,
  type RevenueReconciliation,
  type RevenueSummary,
  type RevenueTransaction,
  type RevenueTransactionPage,
  type RevenueTrends,
  STATUS_GROUPS,
  TREND_PERIODS,
  type Unavailable,
} from '@/types/organization-revenue';

/*
 * Narrowing parsers for the revenue dashboard. A malformed amount is an error (the widget shows
 * its error state), never a silent zero. Amounts stay decimal strings until they are formatted.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONEY = /^-?\d+\.\d{2}$/;

function day(value: unknown): string {
  const result = text(value);
  if (!DAY.test(result)) throw new ShapeError();
  return result;
}

/** A 2-place decimal string such as "1500.00" or "-20.50". */
export function amount(value: unknown): string {
  const result = text(value);
  if (!MONEY.test(result)) throw new ShapeError();
  return result;
}

function period(value: unknown): ReportingPeriod {
  const raw = record(value);
  return { from: day(raw.from), to: day(raw.to) };
}

export function unavailable(value: unknown): Unavailable {
  const raw = record(value);
  if (raw.available !== false) throw new ShapeError();
  return { available: false, reason: text(raw.reason), message: text(raw.message) };
}

function availability(value: unknown): Availability {
  const raw = record(value);
  return raw.available === true ? { available: true } : unavailable(raw);
}

function namedRef(value: unknown): NamedRef {
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name), isActive: bool(raw.isActive) };
}

function context(raw: UnknownRecord): RevenueContext {
  return {
    currency: text(raw.currency),
    period: period(raw.period),
    purpose: oneOf(raw.purpose, PURPOSES),
    timeZone: text(raw.timeZone),
  };
}

function breakdown(raw: UnknownRecord): Breakdown {
  return {
    gross: amount(raw.gross),
    collectedCount: count(raw.collectedCount),
    refunds: amount(raw.refunds),
    refundCount: count(raw.refundCount),
    net: amount(raw.net),
    pendingAmount: amount(raw.pendingAmount),
    pendingCount: count(raw.pendingCount),
    failedAmount: amount(raw.failedAmount),
    failedCount: count(raw.failedCount),
  };
}

function modeRow(value: unknown): ModeRow {
  const raw = record(value);
  return { paymentCount: count(raw.paymentCount), ...breakdown(raw) };
}

export const parseRevenueOptions = (payload: unknown): RevenueOptions =>
  parseEnvelope(payload, 'revenue options', (data) => {
    const raw = record(data);
    const widgets = record(raw.widgets);
    const filters = record(raw.filters);
    return {
      timeZone: text(raw.timeZone),
      today: day(raw.today),
      defaultPeriod: period(raw.defaultPeriod),
      maxRangeDays: count(raw.maxRangeDays),
      defaultCurrency: text(raw.defaultCurrency),
      currencies: list(raw.currencies).map(text),
      purposes: list(raw.purposes).map((item) => oneOf(item, PURPOSES)),
      defaultPurpose: oneOf(raw.defaultPurpose, PURPOSES),
      statuses: list(raw.statuses).map((item) => oneOf(item, PAYMENT_STATUSES)),
      methods: list(raw.methods).map(text),
      trendPeriods: list(raw.trendPeriods).map((item) => oneOf(item, TREND_PERIODS)),
      schools: list(raw.schools).map(namedRef),
      categories: list(raw.categories).map(namedRef),
      widgets: {
        taxes: availability(widgets.taxes),
        discounts: availability(widgets.discounts),
        reconciliation: availability(widgets.reconciliation),
      },
      filters: {
        examCycle: availability(filters.examCycle),
        paymentMode: availability(filters.paymentMode),
        payerType: availability(filters.payerType),
      },
    };
  });

export const parseRevenueSummary = (payload: unknown): RevenueSummary =>
  parseEnvelope(payload, 'revenue summary', (data) => {
    const raw = record(data);
    const undated = record(raw.undatedRefunds);
    return {
      ...context(raw),
      gross: amount(raw.gross),
      collectedCount: count(raw.collectedCount),
      refunds: amount(raw.refunds),
      refundCount: count(raw.refundCount),
      net: amount(raw.net),
      taxes: unavailable(raw.taxes),
      undatedRefunds: { count: count(undated.count), amount: amount(undated.amount) },
    };
  });

export const parseRevenueTrends = (payload: unknown): RevenueTrends =>
  parseEnvelope(payload, 'revenue trends', (data) => {
    const raw = record(data);
    return {
      ...context(raw),
      groupBy: oneOf(raw.groupBy, TREND_PERIODS),
      examCycle: unavailable(raw.examCycle),
      points: list(raw.points).map((item) => {
        const point = record(item);
        return {
          key: day(point.key),
          from: day(point.from),
          to: day(point.to),
          gross: amount(point.gross),
          collectedCount: count(point.collectedCount),
          refunds: amount(point.refunds),
          refundCount: count(point.refundCount),
          net: amount(point.net),
        };
      }),
    };
  });

export const parseRevenueBySchool = (payload: unknown): RevenueBySchool =>
  parseEnvelope(payload, 'revenue by school', (data) => {
    const raw = record(data);
    return {
      ...context(raw),
      items: list(raw.items).map((item) => {
        const row = record(item);
        return { school: row.school === null ? null : namedRef(row.school), ...breakdown(row) };
      }),
    };
  });

export const parseRevenueByCategory = (payload: unknown): RevenueByCategory =>
  parseEnvelope(payload, 'revenue by category', (data) => {
    const raw = record(data);
    return {
      ...context(raw),
      discounts: unavailable(raw.discounts),
      items: list(raw.items).map((item) => {
        const row = record(item);
        return {
          category: row.category === null ? null : namedRef(row.category),
          paymentCount: count(row.paymentCount),
          ...breakdown(row),
        };
      }),
    };
  });

export const parseRevenueByPaymentMode = (payload: unknown): RevenueByPaymentMode =>
  parseEnvelope(payload, 'revenue by payment mode', (data) => {
    const raw = record(data);
    const modes = record(raw.modes);
    const payers = record(raw.payerTypes);
    return {
      ...context(raw),
      modes: { ONLINE: modeRow(modes.ONLINE), OFFLINE: unavailable(modes.OFFLINE) },
      payerTypes: {
        INDIVIDUAL: modeRow(payers.INDIVIDUAL),
        SCHOOL_SPONSORED: unavailable(payers.SCHOOL_SPONSORED),
      },
      methods: list(raw.methods).map((item) => {
        const row = record(item);
        return { method: text(row.method), ...modeRow(row) };
      }),
    };
  });

export const parseRevenuePaymentStatus = (payload: unknown): RevenuePaymentStatus =>
  parseEnvelope(payload, 'payment status', (data) => {
    const raw = record(data);
    return {
      ...context(raw),
      statuses: list(raw.statuses).map((item) => {
        const row = record(item);
        return {
          status: oneOf(row.status, PAYMENT_STATUSES),
          group: oneOf(row.group, STATUS_GROUPS),
          count: count(row.count),
          amount: amount(row.amount),
          refundedAmount: amount(row.refundedAmount),
        };
      }),
      groups: list(raw.groups).map((item) => {
        const row = record(item);
        return {
          group: oneOf(row.group, STATUS_GROUPS),
          count: count(row.count),
          amount: amount(row.amount),
        };
      }),
      reversals: unavailable(raw.reversals),
    };
  });

export const parseRevenueDiscounts = (payload: unknown): RevenueDiscounts =>
  parseEnvelope(payload, 'discounts', (data) => {
    const raw = record(data);
    return {
      ...context(raw),
      discounts: unavailable(raw.discounts),
      coupons: unavailable(raw.coupons),
    };
  });

function ref(value: unknown): { id: string; name: string } | null {
  if (value === null) return null;
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name) };
}

function transaction(value: unknown): RevenueTransaction {
  const raw = record(value);
  const student = ref(raw.student);
  if (!student) throw new ShapeError();
  return {
    paymentId: text(raw.paymentId),
    gatewayTransactionId: nullableText(raw.gatewayTransactionId),
    gatewayOrderId: nullableText(raw.gatewayOrderId),
    student,
    school: ref(raw.school),
    category: ref(raw.category),
    purpose: oneOf(raw.purpose, ['REGISTRATION_FEE', 'EXAM_FEE'] as const),
    method: text(raw.method),
    currency: text(raw.currency),
    amount: amount(raw.amount),
    paidAmount: amount(raw.paidAmount),
    refundedAmount: amount(raw.refundedAmount),
    netAmount: amount(raw.netAmount),
    status: oneOf(raw.status, PAYMENT_STATUSES),
    statusGroup: oneOf(raw.statusGroup, STATUS_GROUPS),
    transactionDate: text(raw.transactionDate),
    paidAt: nullableText(raw.paidAt),
    lastRefundAt: nullableText(raw.lastRefundAt),
  };
}

export const parseRevenueTransactions = (payload: unknown): RevenueTransactionPage =>
  parseEnvelope(payload, 'revenue transactions', (data) => {
    const raw = record(data);
    const totals = record(raw.totals);
    return {
      ...context(raw),
      items: list(raw.items).map(transaction),
      page: pageMeta(raw.page),
      totals: {
        count: count(totals.count),
        amount: amount(totals.amount),
        paidAmount: amount(totals.paidAmount),
        refundedAmount: amount(totals.refundedAmount),
        netAmount: amount(totals.netAmount),
      },
    };
  });

export const parseRevenueReconciliation = (payload: unknown): RevenueReconciliation =>
  parseEnvelope(payload, 'reconciliation', (data) => {
    const raw = record(data);
    const internal = record(raw.internal);
    return {
      ...context(raw),
      status: oneOf(raw.status, ['NOT_AVAILABLE'] as const),
      reconciliation: unavailable(raw.reconciliation),
      internal: {
        successfulCount: count(internal.successfulCount),
        collectedAmount: amount(internal.collectedAmount),
        refundCount: count(internal.refundCount),
        refundAmount: amount(internal.refundAmount),
      },
    };
  });
