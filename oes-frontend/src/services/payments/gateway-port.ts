import { type GatewayPaymentResult, type PaymentOrder } from '@/types/payments';

/**
 * A seam for features that need the payment gateway's checkout without importing the payments
 * feature (features never import features). The payments feature registers a loader for its
 * gateway when its routes are created; any other feature reads it here. Only the public order
 * the backend created goes in, and only the gateway's own report comes out: the backend still
 * verifies it.
 */
export type GatewayCheckoutOutcome =
  { kind: 'completed'; result: GatewayPaymentResult } | { kind: 'dismissed' } | { kind: 'failed' };

export interface PaymentGatewayPort {
  open(order: PaymentOrder, context: { appName: string }): Promise<GatewayCheckoutOutcome>;
}

export class PaymentGatewayNotRegisteredError extends Error {
  constructor() {
    super('No payment gateway is registered');
    this.name = 'PaymentGatewayNotRegisteredError';
  }
}

type GatewayLoader = () => Promise<PaymentGatewayPort>;

let loader: GatewayLoader | null = null;

/** Called by the payments feature; a later call replaces the earlier one (tests use this). */
export function registerPaymentGateway(next: GatewayLoader | null): void {
  loader = next;
}

/** The registered gateway; throws {@link PaymentGatewayNotRegisteredError} when there is none. */
export async function loadPaymentGateway(): Promise<PaymentGatewayPort> {
  if (!loader) throw new PaymentGatewayNotRegisteredError();
  return loader();
}
