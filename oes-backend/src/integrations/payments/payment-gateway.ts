import type { VerifiedWebhookEvent } from '../webhooks/webhook.types.js';

/**
 * Payment gateway boundary. Interface only: no payment flow exists in the foundation and the
 * mock never moves money. Rules for the future payments module:
 *
 * - Amounts are integers in the minor unit (paise, cents) with an ISO-4217 currency. Never
 *   use floats.
 * - Every create call carries an idempotency key derived from our own order ID.
 * - The final payment state comes from a verified webhook or a server-side status query,
 *   never from the browser redirect.
 * - Card data never touches our servers (use hosted checkout/tokenization to stay out of PCI
 *   scope).
 */
export interface CreateCheckoutInput {
  readonly orderReference: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly idempotencyKey: string;
  readonly returnUrl: string;
}

export interface CheckoutSession {
  readonly providerReference: string;
  readonly redirectUrl: string;
}

export type PaymentStatus = 'pending' | 'succeeded' | 'failed' | 'refunded';

export interface PaymentGateway {
  createCheckout(input: CreateCheckoutInput): Promise<CheckoutSession>;
  getPaymentStatus(providerReference: string): Promise<PaymentStatus>;
  /** Verifies signature and freshness, then parses. Throws on any verification failure. */
  parseWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | undefined>>,
  ): Promise<VerifiedWebhookEvent>;
}

export class MockPaymentGateway implements PaymentGateway {
  private readonly statuses = new Map<string, PaymentStatus>();

  createCheckout(input: CreateCheckoutInput): Promise<CheckoutSession> {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      return Promise.reject(new RangeError('amountMinor must be a positive integer'));
    }
    const providerReference = `mock-pay-${input.idempotencyKey}`;
    this.statuses.set(providerReference, 'pending');
    return Promise.resolve({
      providerReference,
      redirectUrl: `${input.returnUrl}?mock=1&ref=${providerReference}`,
    });
  }

  getPaymentStatus(providerReference: string): Promise<PaymentStatus> {
    return Promise.resolve(this.statuses.get(providerReference) ?? 'failed');
  }

  parseWebhook(): Promise<VerifiedWebhookEvent> {
    return Promise.reject(new Error('Mock payment gateway does not receive webhooks'));
  }
}
