import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { PAYMENT_ENDPOINTS } from '@/services/endpoints';
import {
  type AttemptStatus,
  type CouponQuote,
  type FeePaymentStatus,
  type OpenPaymentOrder,
  type PaymentOrder,
  type PaymentStatusDetails,
  type PaymentVerification,
  type RegistrationFee,
  type VerifyPaymentRequest,
} from '@/types/payments';

type UnknownRecord = Record<string, unknown>;

export const REGISTRATION_FEE_QUERY_KEY = ['student', 'payments', 'registration-fee'] as const;

export function paymentStatusQueryKey(paymentId: string) {
  return [...REGISTRATION_FEE_QUERY_KEY, 'status', paymentId] as const;
}

const ATTEMPT_STATUSES: readonly AttemptStatus[] = ['PENDING', 'SUCCESS', 'FAILED', 'ABANDONED'];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** A non-negative amount: a number, or a decimal string (as PostgreSQL `numeric` serializes). */
function amount(value: unknown): number | null {
  const parsed =
    typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function currency(value: unknown): string | null {
  const code = text(value)?.toUpperCase() ?? null;
  return code && /^[A-Z]{3}$/.test(code) ? code : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function attemptStatus(value: unknown): AttemptStatus | null {
  return ATTEMPT_STATUSES.find((status) => status === value) ?? null;
}

function invalid(what: string): ApiError {
  return new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
}

/** Unwraps `{ success, data }`; a body without `data` is a contract break. */
function data(payload: unknown, what: string): UnknownRecord {
  if (!isRecord(payload) || !isRecord(payload.data)) throw invalid(what);
  return payload.data;
}

/** Whitelisted fields only; anything card- or credential-like the backend might send is dropped. */
export function parseRegistrationFee(payload: unknown): RegistrationFee {
  const body = data(payload, 'registration fee');
  const baseAmount = amount(body.baseAmount);
  const totalAmount = amount(body.totalAmount);
  const code = currency(body.currency);
  if (baseAmount === null || totalAmount === null || !code) throw invalid('registration fee');
  const status: FeePaymentStatus =
    body.paymentStatus === 'REFUNDED'
      ? 'REFUNDED'
      : (attemptStatus(body.paymentStatus) ?? 'UNKNOWN');
  return {
    baseAmount,
    taxAmount: amount(body.taxAmount),
    discountAmount: amount(body.discountAmount),
    totalAmount,
    currency: code,
    paymentStatus: status,
    paymentId: text(body.paymentId),
    examCycleId: text(body.examCycleId),
    openOrder: parseOpenOrder(body.openOrder),
  };
}

/** The open order, only when complete: a partial one could not be continued safely. */
function parseOpenOrder(value: unknown): OpenPaymentOrder | null {
  if (!isRecord(value)) return null;
  const paymentId = text(value.paymentId);
  const idempotencyKey = text(value.idempotencyKey);
  const total = amount(value.amount);
  const code = currency(value.currency);
  if (!paymentId || !idempotencyKey || total === null || !code) return null;
  return {
    paymentId,
    idempotencyKey,
    couponCode: text(value.couponCode),
    amount: total,
    currency: code,
    gatewayOrderCreated: value.gatewayOrderCreated === true,
  };
}

export function parseCouponQuote(payload: unknown, couponCode: string): CouponQuote {
  const body = data(payload, 'coupon');
  const discountAmount = amount(body.discountAmount);
  const totalAmount = amount(body.totalAmount);
  if (discountAmount === null || totalAmount === null) throw invalid('coupon');
  return { couponCode, discountAmount, totalAmount, currency: currency(body.currency) };
}

export function parsePaymentOrder(payload: unknown): PaymentOrder {
  const body = data(payload, 'payment order');
  const paymentId = text(body.paymentId);
  const orderId = text(body.orderId ?? body.gatewayOrderId);
  const total = amount(body.amount);
  const code = currency(body.currency);
  const checkoutRequired = body.checkoutRequired !== false;
  if (!paymentId || total === null || !code || (checkoutRequired && !orderId)) {
    throw invalid('payment order');
  }
  return {
    paymentId,
    orderId,
    amount: total,
    currency: code,
    gatewayKey: text(body.gatewayKey),
    checkoutRequired,
  };
}

export function parsePaymentVerification(payload: unknown): PaymentVerification {
  const body = data(payload, 'payment verification');
  const status = attemptStatus(body.paymentStatus);
  if (!status) throw invalid('payment verification');
  return {
    paymentStatus: status,
    accountStatus: text(body.accountStatus)?.toUpperCase() ?? null,
    examAccess: bool(body.examAccess),
  };
}

export function parsePaymentStatus(payload: unknown, paymentId: string): PaymentStatusDetails {
  const body = data(payload, 'payment status');
  const verification = parsePaymentVerification(payload);
  const paidAt = text(body.paidAt);
  return {
    ...verification,
    paymentId: text(body.paymentId) ?? paymentId,
    amount: amount(body.amount ?? body.totalAmount),
    currency: currency(body.currency),
    gatewayPaymentId: text(body.gatewayPaymentId),
    paidAt: paidAt && !Number.isNaN(Date.parse(paidAt)) ? paidAt : null,
    retryAllowed: bool(body.retryAllowed),
    message: text(body.message ?? body.failureReason),
  };
}

/**
 * Registration-fee payment. The backend calculates every amount, creates orders and verifies
 * gateway signatures; this service never decides that a payment succeeded and never sends an
 * amount. No secrets or card data pass through here.
 */
export const paymentService = {
  async fetchRegistrationFee(signal?: AbortSignal): Promise<RegistrationFee> {
    const payload = await http.get<unknown>(PAYMENT_ENDPOINTS.registrationFee, { signal });
    return parseRegistrationFee(payload);
  },

  /** `examCycleId` is sent when the fee response named one (the backend can infer it). */
  async validateCoupon(
    couponCode: string,
    examCycleId: string | null = null,
  ): Promise<CouponQuote> {
    const payload = await http.post<unknown>(PAYMENT_ENDPOINTS.validateCoupon, {
      couponCode,
      ...(examCycleId ? { examCycleId } : {}),
    });
    return parseCouponQuote(payload, couponCode);
  },

  /**
   * The same idempotency key is reused for every retry of one attempt, so a repeated click,
   * refresh or network retry gets the same order back instead of a second one.
   */
  async createOrder(request: {
    couponCode: string | null;
    idempotencyKey: string;
    /** Sent when the fee response named the exam cycle. */
    examCycleId?: string | null;
    /** The failed or abandoned payment this order retries (its history is kept). */
    retryPaymentId?: string | null;
  }): Promise<PaymentOrder> {
    const payload = await http.post<unknown>(
      PAYMENT_ENDPOINTS.createOrder,
      {
        ...(request.couponCode ? { couponCode: request.couponCode } : {}),
        ...(request.examCycleId ? { examCycleId: request.examCycleId } : {}),
        ...(request.retryPaymentId ? { retryPaymentId: request.retryPaymentId } : {}),
      },
      { headers: { 'Idempotency-Key': request.idempotencyKey } },
    );
    return parsePaymentOrder(payload);
  },

  async verifyPayment(request: VerifyPaymentRequest): Promise<PaymentVerification> {
    const payload = await http.post<unknown>(PAYMENT_ENDPOINTS.verify, {
      paymentId: request.paymentId,
      gatewayOrderId: request.gatewayOrderId,
      gatewayPaymentId: request.gatewayPaymentId,
      ...(request.signature ? { signature: request.signature } : {}),
    });
    return parsePaymentVerification(payload);
  },

  async fetchPaymentStatus(paymentId: string, signal?: AbortSignal): Promise<PaymentStatusDetails> {
    const payload = await http.get<unknown>(PAYMENT_ENDPOINTS.status(paymentId), { signal });
    return parsePaymentStatus(payload, paymentId);
  },
};
