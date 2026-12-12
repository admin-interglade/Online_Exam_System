import { IS_DEVELOPMENT_BUILD } from '@/app/configuration/env';
import { type PaymentOrder } from '@/types/payments';

import { type GatewayOutcome, type PaymentGatewayAdapter } from './gateway-types';
import { razorpayGateway } from './razorpay-gateway';

export {
  type GatewayOutcome,
  GatewayUnavailableError,
  type PaymentGatewayAdapter,
} from './gateway-types';

/** The public key the backend's local mock gateway sends instead of a Razorpay key. */
export const MOCK_CHECKOUT_KEY = 'mock_checkout_key';

/**
 * The local test checkout is used only in a development build AND only for an order created by
 * the backend's mock gateway. Any real gateway key always goes to Razorpay.
 */
export function usesDevCheckout(order: PaymentOrder, isDevelopment: boolean): boolean {
  return isDevelopment && order.gatewayKey === MOCK_CHECKOUT_KEY;
}

/**
 * The configured gateway. The create-order contract (gateway order id + public key) is Razorpay
 * Standard Checkout's; switching provider means swapping this adapter only. In development the
 * mock gateway's orders open a local test dialog instead. `IS_DEVELOPMENT_BUILD` is a build-time
 * constant, so production bundles drop this branch: no loaded chunk references the dev gateway
 * (Rolldown may still write its chunk file to dist, unreferenced and never fetched).
 */
export const paymentGateway: PaymentGatewayAdapter = {
  async open(order: PaymentOrder, context: { appName: string }): Promise<GatewayOutcome> {
    // Kept as a literal `if (IS_DEVELOPMENT_BUILD …)` so production builds remove the branch.
    if (IS_DEVELOPMENT_BUILD && usesDevCheckout(order, IS_DEVELOPMENT_BUILD)) {
      const { devGateway } = await import('./dev-gateway');
      return devGateway.open(order, context);
    }
    return razorpayGateway.open(order, context);
  },
};
