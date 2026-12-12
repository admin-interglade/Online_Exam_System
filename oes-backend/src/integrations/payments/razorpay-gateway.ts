import { createHmac } from 'node:crypto';

import type { Logger } from 'pino';
import { z } from 'zod';

import { isProviderError, ProviderError } from '../errors.js';
import { createHttpClient, type HttpClient } from '../http/http-client.js';
import type { VerifiedWebhookEvent } from '../webhooks/webhook.types.js';

import {
  checkoutSignature,
  type CreateOrderInput,
  type CreateRefundInput,
  type GatewayOrder,
  type GatewayPayment,
  type GatewayPaymentStatus,
  type GatewayRefund,
  type GatewayRefundStatus,
  type ListPaymentsInput,
  type PaymentGateway,
  type PaymentWebhookPayload,
  safeEqualHex,
  type VerifyCheckoutInput,
} from './payment-gateway.js';

/**
 * Live Razorpay adapter (REST API v1, https://razorpay.com/docs/api/). Every call goes through the
 * shared HTTP client (HTTPS, timeouts, bounded retries, correlation id); every vendor failure
 * becomes a `ProviderError`. Amounts are integer paise both ways, so no conversion happens here.
 *
 * Signatures:
 * - checkout callback: hex HMAC-SHA256 of `order_id|payment_id` with the key secret;
 * - webhooks: hex HMAC-SHA256 of the raw body with the webhook secret (`X-Razorpay-Signature`),
 *   de-duplicated on `X-Razorpay-Event-Id`.
 */
export const RAZORPAY_API_BASE_URL = 'https://api.razorpay.com';
export const RAZORPAY_WEBHOOK_HEADERS = {
  signature: 'x-razorpay-signature',
  eventId: 'x-razorpay-event-id',
} as const;
/** Razorpay retries a webhook for about 24 hours; anything older is refused as a replay. */
const WEBHOOK_MAX_AGE_SECONDS = 48 * 3600;
const PAGE_SIZE = 100;
const PROVIDER = 'razorpay';

export interface RazorpayGatewayOptions {
  readonly keyId: string;
  readonly keySecret: string;
  readonly webhookSecret: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly logger: Logger;
  /** Test seam: a stub client instead of the real HTTP client. */
  readonly http?: HttpClient;
  readonly baseUrl?: string;
  readonly now?: () => Date;
}

const orderSchema = z.object({ id: z.string(), amount: z.number().int(), currency: z.string() });

const paymentSchema = z.object({
  id: z.string(),
  order_id: z.string().nullable().optional(),
  status: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  method: z.string().nullable().optional(),
  error_code: z.string().nullable().optional(),
  error_description: z.string().nullable().optional(),
  created_at: z.number(),
  amount_refunded: z.number().int().nullable().optional(),
});
type RazorpayPayment = z.infer<typeof paymentSchema>;

const collectionSchema = z.object({ items: z.array(paymentSchema) });

const refundSchema = z.object({
  id: z.string(),
  payment_id: z.string(),
  amount: z.number().int(),
  status: z.string(),
});

const webhookSchema = z.object({
  event: z.string().min(1),
  created_at: z.number(),
  payload: z
    .object({
      payment: z.object({ entity: paymentSchema }).optional(),
    })
    .loose()
    .optional(),
});

const PAYMENT_STATUSES: Readonly<Record<string, GatewayPaymentStatus>> = {
  created: 'created',
  authorized: 'authorized',
  captured: 'captured',
  failed: 'failed',
  refunded: 'refunded',
};

/** Razorpay payment entity → normalized payment. Unknown statuses count as `created`. */
export function mapRazorpayPayment(payment: RazorpayPayment): GatewayPayment {
  return {
    paymentId: payment.id,
    orderId: payment.order_id ?? null,
    status: PAYMENT_STATUSES[payment.status] ?? 'created',
    amountMinor: payment.amount,
    currency: payment.currency.toUpperCase(),
    method: payment.method ?? null,
    providerStatus: payment.status,
    errorCode: payment.error_code ?? null,
    errorDescription: payment.error_description ?? null,
    createdAt: new Date(payment.created_at * 1000),
    amountRefundedMinor: payment.amount_refunded ?? 0,
  };
}

function mapRefundStatus(status: string): GatewayRefundStatus {
  if (status === 'processed') return 'processed';
  if (status === 'failed') return 'failed';
  return 'pending';
}

/** Hex HMAC-SHA256 of the raw webhook body (Razorpay's webhook scheme). */
export function razorpayWebhookSignature(secret: string, rawBody: Buffer): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

export class RazorpayPaymentGateway implements PaymentGateway {
  readonly provider = PROVIDER;
  readonly checkoutKey: string;
  private readonly http: HttpClient;
  private readonly now: () => Date;

  constructor(private readonly options: RazorpayGatewayOptions) {
    this.checkoutKey = options.keyId;
    this.now = options.now ?? (() => new Date());
    const basic = Buffer.from(`${options.keyId}:${options.keySecret}`).toString('base64');
    this.http =
      options.http ??
      createHttpClient({
        provider: PROVIDER,
        baseUrl: options.baseUrl ?? RAZORPAY_API_BASE_URL,
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
        logger: options.logger,
        defaultHeaders: { authorization: `Basic ${basic}` },
      });
  }

  private async call<T>(request: Parameters<HttpClient['request']>[0] & { schema: z.ZodType<T> }) {
    try {
      return (await this.http.request(request)).data;
    } catch (error) {
      if (isProviderError(error)) throw error;
      throw new ProviderError(PROVIDER, 'network', { cause: error });
    }
  }

  async createOrder(input: CreateOrderInput): Promise<GatewayOrder> {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new ProviderError(PROVIDER, 'bad_request', { message: 'amount must be positive' });
    }
    const order = await this.call({
      method: 'POST',
      path: '/v1/orders',
      body: {
        amount: input.amountMinor,
        currency: input.currency,
        receipt: input.receipt.slice(0, 40),
        ...(input.notes ? { notes: input.notes } : {}),
      },
      idempotencyKey: input.idempotencyKey,
      schema: orderSchema,
    });
    return { orderId: order.id, amountMinor: order.amount, currency: order.currency.toUpperCase() };
  }

  verifyCheckoutSignature(input: VerifyCheckoutInput): boolean {
    if (!input.orderId || !input.paymentId || !input.signature) return false;
    return safeEqualHex(
      checkoutSignature(this.options.keySecret, input.orderId, input.paymentId),
      input.signature.toLowerCase(),
    );
  }

  async fetchPayment(paymentId: string): Promise<GatewayPayment> {
    const payment = await this.call({
      method: 'GET',
      path: `/v1/payments/${encodeURIComponent(paymentId)}`,
      schema: paymentSchema,
    });
    return mapRazorpayPayment(payment);
  }

  async fetchOrderPayments(orderId: string): Promise<readonly GatewayPayment[]> {
    const page = await this.call({
      method: 'GET',
      path: `/v1/orders/${encodeURIComponent(orderId)}/payments`,
      schema: collectionSchema,
    });
    return page.items.map(mapRazorpayPayment);
  }

  async createRefund(input: CreateRefundInput): Promise<GatewayRefund> {
    const refund = await this.call({
      method: 'POST',
      path: `/v1/payments/${encodeURIComponent(input.paymentId)}/refund`,
      body: {
        amount: input.amountMinor,
        // Razorpay keeps the receipt with the refund, which ties it to our idempotency key.
        receipt: input.idempotencyKey.slice(0, 40),
        ...(input.notes ? { notes: input.notes } : {}),
      },
      idempotencyKey: input.idempotencyKey,
      schema: refundSchema,
    });
    return {
      refundId: refund.id,
      paymentId: refund.payment_id,
      amountMinor: refund.amount,
      status: mapRefundStatus(refund.status),
    };
  }

  async fetchRefund(paymentId: string, refundId: string): Promise<GatewayRefund> {
    const refund = await this.call({
      method: 'GET',
      path: `/v1/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`,
      schema: refundSchema,
    });
    return {
      refundId: refund.id,
      paymentId: refund.payment_id,
      amountMinor: refund.amount,
      status: mapRefundStatus(refund.status),
    };
  }

  async listPayments(input: ListPaymentsInput): Promise<readonly GatewayPayment[]> {
    const from = Math.floor(input.from.getTime() / 1000);
    // Our range is [from, to); Razorpay's `to` is inclusive.
    const to = Math.ceil(input.to.getTime() / 1000) - 1;
    const payments: GatewayPayment[] = [];
    for (let skip = 0; ; skip += PAGE_SIZE) {
      const page = await this.call({
        method: 'GET',
        path: '/v1/payments',
        query: { from, to, count: PAGE_SIZE, skip },
        schema: collectionSchema,
      });
      payments.push(...page.items.map(mapRazorpayPayment));
      if (page.items.length < PAGE_SIZE) break;
    }
    return payments;
  }

  parseWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
  ): Promise<VerifiedWebhookEvent> {
    const signature = headers[RAZORPAY_WEBHOOK_HEADERS.signature];
    const eventId = headers[RAZORPAY_WEBHOOK_HEADERS.eventId];
    const reject = (message: string) =>
      Promise.reject(new ProviderError(PROVIDER, 'unauthorized', { message }));
    if (!signature || !eventId) return reject('webhook signature or event id missing');
    const expected = razorpayWebhookSignature(this.options.webhookSecret, rawBody);
    if (!safeEqualHex(expected, signature.toLowerCase())) {
      return reject('webhook signature mismatch');
    }
    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString('utf8'));
    } catch (error) {
      return Promise.reject(new ProviderError(PROVIDER, 'invalid_response', { cause: error }));
    }
    const parsed = webhookSchema.safeParse(json);
    if (!parsed.success) {
      return Promise.reject(
        new ProviderError(PROVIDER, 'invalid_response', { cause: parsed.error }),
      );
    }
    const occurredAt = new Date(parsed.data.created_at * 1000);
    if (Math.abs(this.now().getTime() - occurredAt.getTime()) > WEBHOOK_MAX_AGE_SECONDS * 1000) {
      return reject('webhook too old');
    }
    const entity = parsed.data.payload?.payment?.entity;
    const payload: PaymentWebhookPayload = { payment: entity ? mapRazorpayPayment(entity) : null };
    return Promise.resolve({
      provider: PROVIDER,
      eventId: eventId.slice(0, 128),
      type: parsed.data.event,
      occurredAt,
      payload,
    });
  }
}
