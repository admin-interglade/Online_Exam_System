import { type PaymentGatewayAdapter } from './gateway-types';
import { razorpayGateway } from './razorpay-gateway';

export {
  type GatewayOutcome,
  GatewayUnavailableError,
  type PaymentGatewayAdapter,
} from './gateway-types';

/**
 * The configured gateway. The create-order contract (gateway order id + public key) is Razorpay
 * Standard Checkout's; switching provider means swapping this adapter only.
 */
export const paymentGateway: PaymentGatewayAdapter = razorpayGateway;
