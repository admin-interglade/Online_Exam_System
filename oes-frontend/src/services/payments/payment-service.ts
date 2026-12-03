import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { PAYMENT_ENDPOINTS } from '@/services/endpoints';
import {
  type CheckoutInstructions,
  type PaymentMoney,
  type PaymentOrder,
  type PaymentTransaction,
  type RegistrationPayment,
  type RegistrationPaymentStatus,
} from '@/types/payments';

type UnknownRecord = Record<string, unknown>;

export const REGISTRATION_PAYMENT_QUERY_KEY = ['student', 'payments', 'registration'] as const;

const STATUSES: readonly RegistrationPaymentStatus[] = [
  'DUE',
  'PENDING',
  'PAID',
  'FAILED',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
  'SPONSORED',
  'EXEMPT',
];
const TRANSACTION_STATUSES: readonly PaymentTransaction['status'][] = [
  'CREATED',
  'PENDING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function invalid(what: string): ApiError {
  return new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
}

function data(payload: unknown, what: string): UnknownRecord {
  if (!isRecord(payload) || !isRecord(payload.data)) throw invalid(what);
  return payload.data;
}

function money(value: unknown): PaymentMoney | null {
  if (!isRecord(value)) return null;
  const amountMinor = value.amountMinor;
  const currency = text(value.currency);
  return typeof amountMinor === 'number' &&
    Number.isInteger(amountMinor) &&
    amountMinor >= 0 &&
    currency &&
    /^[A-Z]{3}$/.test(currency)
    ? { amountMinor, currency }
    : null;
}

function transaction(value: unknown): PaymentTransaction | null {
  if (!isRecord(value)) return null;
  const reference = text(value.reference);
  const amount = money(value.amount);
  const status = TRANSACTION_STATUSES.find((item) => item === value.status);
  if (!reference || !amount || !status) return null;
  const paidAt = text(value.paidAt);
  return {
    reference,
    gatewayReference: text(value.gatewayReference),
    amount,
    paidAt: paidAt && !Number.isNaN(Date.parse(paidAt)) ? paidAt : null,
    status,
    receiptUrl: text(value.receiptUrl),
  };
}

/** Whitelisted fields only; anything card- or credential-like the backend might send is dropped. */
export function parseRegistrationPayment(payload: unknown): RegistrationPayment {
  const body = data(payload, 'registration payment');
  const status = STATUSES.find((item) => item === body.status);
  if (!status) throw invalid('registration payment');
  return {
    status,
    fee: money(body.fee),
    canPay: body.canPay === true,
    retryAllowed: body.retryAllowed === true,
    sponsorName: text(body.sponsorName),
    latestTransaction: transaction(body.latestTransaction),
  };
}

function checkout(value: unknown): CheckoutInstructions | null {
  if (!isRecord(value)) return null;
  if (value.provider === 'razorpay') {
    const keyId = text(value.keyId);
    const providerOrderId = text(value.providerOrderId);
    return keyId && providerOrderId ? { provider: 'razorpay', keyId, providerOrderId } : null;
  }
  if (value.provider === 'redirect') {
    const url = text(value.url);
    return url ? { provider: 'redirect', url } : null;
  }
  return null;
}

export function parsePaymentOrder(payload: unknown): PaymentOrder {
  const body = data(payload, 'payment order');
  const orderId = text(body.orderId);
  const amount = money(body.amount);
  const instructions = checkout(body.checkout);
  if (!orderId || !amount || !instructions) throw invalid('payment order');
  return { orderId, amount, checkout: instructions };
}

/** Thrown when the payment API has not been confirmed yet (endpoints are null). */
export class PaymentsNotConfiguredError extends ApiError {
  constructor() {
    super('notFound', { cause: 'Payment endpoints are not configured' });
  }
}

/**
 * Registration-fee payment. The backend creates orders and verifies gateway signatures; this
 * service never decides that a payment succeeded. No secrets or card data pass through here.
 */
export const paymentService = {
  isConfigured(): boolean {
    return Boolean(
      PAYMENT_ENDPOINTS.registrationStatus &&
      PAYMENT_ENDPOINTS.createRegistrationOrder &&
      PAYMENT_ENDPOINTS.verifyRegistrationOrder,
    );
  },

  async fetchRegistrationPayment(signal?: AbortSignal): Promise<RegistrationPayment> {
    if (!PAYMENT_ENDPOINTS.registrationStatus) throw new PaymentsNotConfiguredError();
    const payload = await http.get<unknown>(PAYMENT_ENDPOINTS.registrationStatus, { signal });
    return parseRegistrationPayment(payload);
  },

  /** One idempotency key per Pay Now attempt, so a retried request never creates two orders. */
  async createRegistrationOrder(idempotencyKey: string): Promise<PaymentOrder> {
    if (!PAYMENT_ENDPOINTS.createRegistrationOrder) throw new PaymentsNotConfiguredError();
    const payload = await http.post<unknown>(
      PAYMENT_ENDPOINTS.createRegistrationOrder,
      {},
      {
        headers: { 'Idempotency-Key': idempotencyKey },
      },
    );
    return parsePaymentOrder(payload);
  },

  /** Sends the gateway's result for server-side verification; resolves with the new status. */
  async verifyRegistrationOrder(
    orderId: string,
    gatewayResult: Readonly<Record<string, string>>,
  ): Promise<RegistrationPayment> {
    if (!PAYMENT_ENDPOINTS.verifyRegistrationOrder) throw new PaymentsNotConfiguredError();
    const payload = await http.post<unknown>(PAYMENT_ENDPOINTS.verifyRegistrationOrder(orderId), {
      gatewayResult,
    });
    return parseRegistrationPayment(payload);
  },
};
