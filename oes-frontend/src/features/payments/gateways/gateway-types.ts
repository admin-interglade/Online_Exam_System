import { type PaymentOrder } from '@/types/payments';

/**
 * What the browser learned from the gateway. None of these is proof of payment: a `completed`
 * result is only forwarded to the backend, which verifies the signature and decides.
 */
export type GatewayOutcome =
  /** The gateway reported a payment; `result` goes to the backend for verification. */
  | { kind: 'completed'; result: Readonly<Record<string, string>> }
  /** The student closed the checkout without paying. */
  | { kind: 'dismissed' }
  /** The gateway reported a declined or failed attempt, then the student closed it. */
  | { kind: 'failed' }
  /** The browser is leaving for a hosted checkout page; the status is checked on return. */
  | { kind: 'redirected' };

/**
 * One payment provider's checkout. Each adapter is isolated in its own file so the final
 * provider choice (Razorpay, PayU, Stripe) only adds or swaps an adapter. Adapters never see
 * card data (the provider's own checkout collects it) or any secret key.
 */
export interface PaymentGatewayAdapter {
  open(order: PaymentOrder, context: { appName: string }): Promise<GatewayOutcome>;
}

export class GatewayUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GatewayUnavailableError';
  }
}
