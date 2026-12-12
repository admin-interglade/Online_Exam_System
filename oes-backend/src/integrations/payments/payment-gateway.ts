import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { ProviderError } from '../errors.js';
import type { VerifiedWebhookEvent } from '../webhooks/webhook.types.js';

/**
 * Payment gateway boundary (order + client checkout + signature model, as used by Razorpay).
 *
 * Rules for every adapter and caller:
 * - Amounts are integers in the minor unit (paise, cents) with an ISO-4217 currency. Never floats.
 * - Every write carries an idempotency key derived from our own records, so a retry never creates a
 *   second order or refund at the gateway.
 * - The browser's checkout callback is never trusted on its own: `verifyCheckoutSignature` must
 *   pass, and the final state comes from the gateway (`fetchPayment` / `fetchOrderPayments`) or a
 *   verified webhook.
 * - Card or bank data never reaches our servers (hosted checkout only).
 * - Vendor errors are mapped to `ProviderError`; nothing vendor-specific leaks to modules.
 */

/** Gateway payment states, normalized. `authorized` is not yet money received. */
export type GatewayPaymentStatus = 'created' | 'authorized' | 'captured' | 'failed' | 'refunded';
export type GatewayRefundStatus = 'pending' | 'processed' | 'failed';

export interface CreateOrderInput {
  /** Our own reference (e.g. the payment id), shown in the gateway dashboard. Max 40 chars. */
  readonly receipt: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly idempotencyKey: string;
  readonly notes?: Readonly<Record<string, string>>;
}

export interface GatewayOrder {
  readonly orderId: string;
  readonly amountMinor: number;
  readonly currency: string;
}

export interface VerifyCheckoutInput {
  readonly orderId: string;
  readonly paymentId: string;
  readonly signature: string;
}

export interface GatewayPayment {
  readonly paymentId: string;
  readonly orderId: string | null;
  readonly status: GatewayPaymentStatus;
  readonly amountMinor: number;
  readonly currency: string;
  /** Method family, e.g. "upi", "card", "netbanking". */
  readonly method: string | null;
  /** Gateway's own status wording, kept for reconciliation. */
  readonly providerStatus: string;
  readonly errorCode: string | null;
  readonly errorDescription: string | null;
  readonly createdAt: Date;
  readonly amountRefundedMinor: number;
}

export interface CreateRefundInput {
  readonly paymentId: string;
  readonly amountMinor: number;
  readonly idempotencyKey: string;
  readonly notes?: Readonly<Record<string, string>>;
}

export interface GatewayRefund {
  readonly refundId: string;
  readonly paymentId: string;
  readonly amountMinor: number;
  readonly status: GatewayRefundStatus;
}

export interface ListPaymentsInput {
  readonly from: Date;
  readonly to: Date;
}

/**
 * `VerifiedWebhookEvent.payload` of a payment gateway webhook, normalized by the adapter.
 * `type` stays the gateway's event name (e.g. `payment.captured`, `payment.failed`, `order.paid`).
 */
export interface PaymentWebhookPayload {
  /** The payment the event is about, when the event carries one. */
  readonly payment: GatewayPayment | null;
}

export function isPaymentWebhookPayload(value: unknown): value is PaymentWebhookPayload {
  return typeof value === 'object' && value !== null && 'payment' in value;
}

export interface PaymentGateway {
  /** Stable provider code stored in `payments.provider`, e.g. "razorpay" or "mock". */
  readonly provider: string;
  /** Public key the browser checkout needs (never a secret). */
  readonly checkoutKey: string;
  createOrder(input: CreateOrderInput): Promise<GatewayOrder>;
  /** Checks the checkout callback signature. Pure, constant-time; never throws on a bad value. */
  verifyCheckoutSignature(input: VerifyCheckoutInput): boolean;
  fetchPayment(paymentId: string): Promise<GatewayPayment>;
  fetchOrderPayments(orderId: string): Promise<readonly GatewayPayment[]>;
  createRefund(input: CreateRefundInput): Promise<GatewayRefund>;
  fetchRefund(paymentId: string, refundId: string): Promise<GatewayRefund>;
  /** All gateway payments created in [from, to), for reconciliation. */
  listPayments(input: ListPaymentsInput): Promise<readonly GatewayPayment[]>;
  /** Verifies signature and freshness, then parses. Throws on any verification failure. */
  parseWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
  ): Promise<VerifiedWebhookEvent>;
}

/** HMAC-SHA256 hex of `orderId|paymentId`, the Razorpay checkout signature scheme. */
export function checkoutSignature(secret: string, orderId: string, paymentId: string): string {
  return createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

export function safeEqualHex(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Secret the mock signs with. Local/test only; the mock never runs in staging or production. */
export const MOCK_PAYMENT_SECRET = 'mock-payment-secret-local-only';
export const MOCK_CHECKOUT_KEY = 'mock_checkout_key';

interface MockOrder extends GatewayOrder {
  readonly createdAt: Date;
}

/**
 * In-memory gateway for local development and tests. Never moves money. A local-only dev route
 * completes an order with `completeOrder` (simulating the student paying in the checkout window),
 * which returns the values the browser callback would carry.
 */
export class MockPaymentGateway implements PaymentGateway {
  readonly provider = 'mock';
  readonly checkoutKey = MOCK_CHECKOUT_KEY;

  private readonly orders = new Map<string, MockOrder>();
  private readonly ordersByKey = new Map<string, string>();
  private readonly payments = new Map<string, GatewayPayment>();
  private readonly refunds = new Map<string, GatewayRefund>();
  private readonly refundsByKey = new Map<string, string>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  createOrder(input: CreateOrderInput): Promise<GatewayOrder> {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      return Promise.reject(new ProviderError(this.provider, 'bad_request'));
    }
    const existing = this.ordersByKey.get(input.idempotencyKey);
    if (existing) return Promise.resolve(this.orders.get(existing) as MockOrder);
    const order: MockOrder = {
      orderId: `order_mock_${randomUUID().replaceAll('-', '').slice(0, 14)}`,
      amountMinor: input.amountMinor,
      currency: input.currency,
      createdAt: this.now(),
    };
    this.orders.set(order.orderId, order);
    this.ordersByKey.set(input.idempotencyKey, order.orderId);
    return Promise.resolve(order);
  }

  verifyCheckoutSignature(input: VerifyCheckoutInput): boolean {
    return safeEqualHex(
      checkoutSignature(MOCK_PAYMENT_SECRET, input.orderId, input.paymentId),
      input.signature,
    );
  }

  /** Simulates the checkout outcome for an order. Returns the browser callback values. */
  completeOrder(
    orderId: string,
    outcome: 'captured' | 'failed' = 'captured',
  ): { orderId: string; paymentId: string; signature: string } {
    const order = this.orders.get(orderId);
    if (!order) throw new ProviderError(this.provider, 'not_found');
    const paymentId = `pay_mock_${randomUUID().replaceAll('-', '').slice(0, 14)}`;
    this.payments.set(paymentId, {
      paymentId,
      orderId,
      status: outcome,
      amountMinor: order.amountMinor,
      currency: order.currency,
      method: 'upi',
      providerStatus: outcome,
      errorCode: outcome === 'failed' ? 'BAD_REQUEST_ERROR' : null,
      errorDescription: outcome === 'failed' ? 'Payment declined (mock)' : null,
      createdAt: this.now(),
      amountRefundedMinor: 0,
    });
    return {
      orderId,
      paymentId,
      signature: checkoutSignature(MOCK_PAYMENT_SECRET, orderId, paymentId),
    };
  }

  fetchPayment(paymentId: string): Promise<GatewayPayment> {
    const payment = this.payments.get(paymentId);
    if (!payment) return Promise.reject(new ProviderError(this.provider, 'not_found'));
    return Promise.resolve(payment);
  }

  fetchOrderPayments(orderId: string): Promise<readonly GatewayPayment[]> {
    if (!this.orders.has(orderId)) {
      return Promise.reject(new ProviderError(this.provider, 'not_found'));
    }
    return Promise.resolve([...this.payments.values()].filter((p) => p.orderId === orderId));
  }

  createRefund(input: CreateRefundInput): Promise<GatewayRefund> {
    const existing = this.refundsByKey.get(input.idempotencyKey);
    if (existing) return Promise.resolve(this.refunds.get(existing) as GatewayRefund);
    const payment = this.payments.get(input.paymentId);
    if (!payment || (payment.status !== 'captured' && payment.status !== 'refunded')) {
      return Promise.reject(new ProviderError(this.provider, 'bad_request'));
    }
    if (
      input.amountMinor <= 0 ||
      payment.amountRefundedMinor + input.amountMinor > payment.amountMinor
    ) {
      return Promise.reject(new ProviderError(this.provider, 'bad_request'));
    }
    const refundedMinor = payment.amountRefundedMinor + input.amountMinor;
    this.payments.set(payment.paymentId, {
      ...payment,
      amountRefundedMinor: refundedMinor,
      status: refundedMinor === payment.amountMinor ? 'refunded' : payment.status,
    });
    const refund: GatewayRefund = {
      refundId: `rfnd_mock_${randomUUID().replaceAll('-', '').slice(0, 14)}`,
      paymentId: input.paymentId,
      amountMinor: input.amountMinor,
      status: 'processed',
    };
    this.refunds.set(refund.refundId, refund);
    this.refundsByKey.set(input.idempotencyKey, refund.refundId);
    return Promise.resolve(refund);
  }

  fetchRefund(paymentId: string, refundId: string): Promise<GatewayRefund> {
    const refund = this.refunds.get(refundId);
    if (!refund || refund.paymentId !== paymentId) {
      return Promise.reject(new ProviderError(this.provider, 'not_found'));
    }
    return Promise.resolve(refund);
  }

  listPayments(input: ListPaymentsInput): Promise<readonly GatewayPayment[]> {
    return Promise.resolve(
      [...this.payments.values()].filter(
        (p) => p.createdAt >= input.from && p.createdAt < input.to,
      ),
    );
  }

  parseWebhook(): Promise<VerifiedWebhookEvent> {
    return Promise.reject(new Error('Mock payment gateway does not receive webhooks'));
  }
}
