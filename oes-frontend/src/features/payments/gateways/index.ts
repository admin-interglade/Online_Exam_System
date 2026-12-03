import { type CheckoutInstructions } from '@/types/payments';

import { type PaymentGatewayAdapter } from './gateway-types';
import { razorpayGateway } from './razorpay-gateway';
import { redirectGateway } from './redirect-gateway';

export {
  type GatewayOutcome,
  GatewayUnavailableError,
  type PaymentGatewayAdapter,
} from './gateway-types';

/**
 * Adapter for the provider named in the backend's order. Adding PayU or Stripe as an embedded
 * checkout means adding one adapter here; nothing else in the payment UI changes.
 */
export const GATEWAYS: Readonly<Record<CheckoutInstructions['provider'], PaymentGatewayAdapter>> = {
  razorpay: razorpayGateway,
  redirect: redirectGateway,
};
