import { type GatewayPaymentResult, type PaymentOrder } from '@/types/payments';

/**
 * What the browser learned from the gateway. None of these is proof of payment: a `completed`
 * result is only forwarded to the backend, which verifies the signature and decides.
 */
export type GatewayOutcome =
  /** The gateway reported a payment; `result` goes to the backend for verification. */
  | { kind: 'completed'; result: GatewayPaymentResult }
  /** The student closed the checkout without paying. */
  | { kind: 'dismissed' }
  /** The gateway reported a declined or failed attempt, then the student closed it. */
  | { kind: 'failed' };

/**
 * One payment provider's checkout. Adapters only ever see the backend-created order and the
 * public gateway key; the provider's own window collects card/UPI/bank details.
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
