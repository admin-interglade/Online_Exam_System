import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { ADMIN_PAYMENT_ENDPOINTS } from '@/services/endpoints';
import {
  type AdminPaymentDetails,
  type AdminPaymentPage,
  type AdminPaymentQuery,
  type AdminPaymentStatus,
  type AdminPaymentSummary,
  type Coded,
  type PaymentAttempt,
  type PaymentRefundStatus,
  type PaymentStatusEvent,
  type Refund,
  type RefundRequest,
  type RefundRequestResult,
  type RefundStatus,
  type RevenueQuery,
  type RevenueReport,
} from '@/types/admin-payments';

type UnknownRecord = Record<string, unknown>;

export const ADMIN_PAYMENTS_QUERY_KEY = ['admin', 'payments'] as const;
export const REVENUE_QUERY_KEY = ['admin', 'reports', 'revenue'] as const;

export const adminPaymentKeys = {
  list: (query: AdminPaymentQuery) => [...ADMIN_PAYMENTS_QUERY_KEY, 'list', query] as const,
  detail: (paymentId: string) => [...ADMIN_PAYMENTS_QUERY_KEY, 'detail', paymentId] as const,
  revenue: (query: RevenueQuery) => [...REVENUE_QUERY_KEY, query] as const,
};

/*
 * Narrowing parsers: whitelisted fields only, so masked gateway payloads, signatures or card data
 * are never kept. Required ids/amounts/statuses that are missing make the page show its error
 * state; optional values become null and are shown as "Not available".
 */

class ShapeError extends Error {}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function requiredText(value: unknown): string {
  const result = optionalText(value);
  if (result === null) throw new ShapeError();
  return result;
}

function optionalAmount(value: unknown): number | null {
  const parsed =
    typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

function requiredAmount(value: unknown): number {
  const result = optionalAmount(value);
  if (result === null) throw new ShapeError();
  return result;
}

function requiredCurrency(value: unknown): string {
  const code = requiredText(value).toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new ShapeError();
  return code;
}

function optionalInstant(value: unknown): string | null {
  const text = optionalText(value);
  return text && !Number.isNaN(Date.parse(text)) ? text : null;
}

function coded<T extends string>(value: unknown, known: readonly T[]): Coded<T> | null {
  const raw = optionalText(value)?.toUpperCase();
  if (!raw) return null;
  return { known: known.find((code) => code === raw) ?? null, raw };
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

const PAYMENT_STATUSES: readonly AdminPaymentStatus[] = [
  'PENDING',
  'SUCCESS',
  'FAILED',
  'ABANDONED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
];
const PAYMENT_REFUND_STATUSES: readonly PaymentRefundStatus[] = [
  'NOT_APPLICABLE',
  'NOT_REFUNDED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
];
const REFUND_STATUSES: readonly RefundStatus[] = ['PENDING', 'SUCCESS', 'FAILED'];

function readSummary(value: unknown): AdminPaymentSummary {
  if (!isRecord(value)) throw new ShapeError();
  const paymentStatus = coded(value.paymentStatus, PAYMENT_STATUSES);
  if (!paymentStatus) throw new ShapeError();
  return {
    paymentId: requiredText(value.paymentId),
    studentId: requiredText(value.studentId),
    studentName: optionalText(value.studentName),
    amount: requiredAmount(value.amount),
    currency: requiredCurrency(value.currency),
    paymentStatus,
    refundStatus: coded(value.refundStatus, PAYMENT_REFUND_STATUSES),
    gatewayTransactionId: optionalText(value.gatewayTransactionId),
    failureReason: optionalText(value.failureReason),
    paymentDate: optionalInstant(value.paymentDate),
    examCycleId: optionalText(value.examCycleId),
    retryAllowed: value.retryAllowed === true,
    refundAllowed: value.refundAllowed === true,
  };
}

function readAttempt(value: unknown, index: number): PaymentAttempt {
  const raw = isRecord(value) ? value : {};
  return {
    id: optionalText(raw.attemptId ?? raw.paymentId ?? raw.id) ?? `attempt-${String(index + 1)}`,
    status: coded(raw.status ?? raw.paymentStatus, PAYMENT_STATUSES),
    amount: optionalAmount(raw.amount),
    gatewayOrderId: optionalText(raw.gatewayOrderId),
    gatewayTransactionId: optionalText(raw.gatewayTransactionId),
    failureReason: optionalText(raw.failureReason),
    at: optionalInstant(raw.createdAt ?? raw.at ?? raw.attemptedAt),
  };
}

function readEvent(value: unknown): PaymentStatusEvent[] {
  if (!isRecord(value)) return [];
  const status = optionalText(value.status ?? value.event);
  if (!status) return [];
  return [
    {
      status,
      at: optionalInstant(value.at ?? value.occurredAt ?? value.createdAt),
      source: optionalText(value.source),
      note: optionalText(value.note ?? value.message),
    },
  ];
}

function readRefund(value: unknown): Refund {
  if (!isRecord(value)) throw new ShapeError();
  const status = coded(value.status, REFUND_STATUSES);
  if (!status) throw new ShapeError();
  return {
    refundId: requiredText(value.refundId ?? value.id),
    amount: requiredAmount(value.amount),
    status,
    reason: optionalText(value.reason),
    gatewayRefundId: optionalText(value.gatewayRefundId),
    requestedAt: optionalInstant(value.requestedAt ?? value.createdAt),
    requestedBy: optionalText(value.requestedBy ?? value.adminName),
    completedAt: optionalInstant(value.completedAt),
  };
}

function guard<T>(what: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
    }
    throw error;
  }
}

function body(payload: unknown): UnknownRecord {
  if (!isRecord(payload) || !isRecord(payload.data)) throw new ShapeError();
  return payload.data;
}

/** `{ data: { payments, pagination: { page, limit, total } } }`, order kept as sent. */
export function parseAdminPaymentPage(payload: unknown): AdminPaymentPage {
  return guard('payment list', () => {
    const data = body(payload);
    if (!Array.isArray(data.payments)) throw new ShapeError();
    const payments = data.payments.map(readSummary);
    const pagination = isRecord(data.pagination) ? data.pagination : {};
    const total = pagination.total;
    return {
      payments,
      total:
        typeof total === 'number' && Number.isInteger(total) && total >= 0
          ? total
          : payments.length,
    };
  });
}

/**
 * Payment details. The ticket's detail response may omit list fields (e.g. `studentName`), so
 * those default rather than fail; eligibility flags are false unless the backend says true.
 */
export function parseAdminPaymentDetails(payload: unknown): AdminPaymentDetails {
  return guard('payment details', () => {
    const data = body(payload);
    const summary = readSummary(data);
    return {
      ...summary,
      capturedAmount: optionalAmount(data.capturedAmount),
      refundedAmount: optionalAmount(data.refundedAmount),
      refundableBalance: optionalAmount(data.refundableBalance),
      attempts: list(data.attemptHistory ?? data.attempts).map(readAttempt),
      statusHistory: list(data.statusHistory ?? data.timeline).flatMap(readEvent),
      refunds: list(data.refunds).map(readRefund),
    };
  });
}

export function parseRefundResult(payload: unknown, paymentId: string): RefundRequestResult {
  return guard('refund', () => {
    const data = body(payload);
    const status = coded(data.status, REFUND_STATUSES);
    if (!status) throw new ShapeError();
    return {
      refundId: requiredText(data.refundId),
      paymentId: optionalText(data.paymentId) ?? paymentId,
      amount: optionalAmount(data.amount),
      status,
    };
  });
}

export function parseRevenueReport(payload: unknown): RevenueReport {
  return guard('revenue report', () => {
    const data = body(payload);
    return {
      currency: requiredCurrency(data.currency),
      grossCollections: requiredAmount(data.grossCollections),
      successfulRefunds: requiredAmount(data.successfulRefunds),
      netCollections: requiredAmount(data.netCollections),
      pendingRefunds: optionalAmount(data.pendingRefunds),
      failedRefunds: optionalAmount(data.failedRefunds),
      from: optionalText(data.from),
      to: optionalText(data.to),
    };
  });
}

/** Drops empty filters so only meaningful query parameters are sent. */
function params(query: object): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(query).filter(
      ([, value]) => value !== null && value !== undefined && value !== '',
    ),
  );
}

/**
 * Organization Admin payments. Refunds go through the backend, which checks eligibility and the
 * refundable balance, calls the gateway and audit-logs the action; nothing is decided here.
 */
export const adminPaymentService = {
  async fetchPayments(query: AdminPaymentQuery, signal?: AbortSignal): Promise<AdminPaymentPage> {
    const payload = await http.get<unknown>(ADMIN_PAYMENT_ENDPOINTS.payments, {
      params: params(query),
      signal,
    });
    return parseAdminPaymentPage(payload);
  },

  async fetchPayment(paymentId: string, signal?: AbortSignal): Promise<AdminPaymentDetails> {
    const payload = await http.get<unknown>(ADMIN_PAYMENT_ENDPOINTS.payment(paymentId), {
      signal,
    });
    return parseAdminPaymentDetails(payload);
  },

  /** The idempotency key travels in the body (as in the ticket) and as the standard header. */
  async requestRefund(paymentId: string, request: RefundRequest): Promise<RefundRequestResult> {
    const payload = await http.post<unknown>(ADMIN_PAYMENT_ENDPOINTS.refunds(paymentId), request, {
      headers: { 'Idempotency-Key': request.idempotencyKey },
    });
    return parseRefundResult(payload, paymentId);
  },

  async fetchRevenue(query: RevenueQuery, signal?: AbortSignal): Promise<RevenueReport> {
    const payload = await http.get<unknown>(ADMIN_PAYMENT_ENDPOINTS.revenue, {
      params: params(query),
      signal,
    });
    return parseRevenueReport(payload);
  },
};
