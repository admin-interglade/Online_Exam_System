import { createRoot } from 'react-dom/client';

import { type PaymentOrder } from '@/types/payments';

import { DevCheckoutDialog } from './DevCheckoutDialog';
import {
  type GatewayOutcome,
  GatewayUnavailableError,
  type PaymentGatewayAdapter,
} from './gateway-types';

/**
 * LOCAL DEVELOPMENT ONLY: the checkout for the backend's mock gateway. It resolves exactly like
 * the Razorpay adapter (`completed` with the callback values, `failed`, or `dismissed`), so the
 * usual verification runs afterwards. Loaded only by a dynamic import behind the development
 * flag (see `./index.ts`), so production bundles never contain it.
 */
export const devGateway: PaymentGatewayAdapter = {
  open(order: PaymentOrder): Promise<GatewayOutcome> {
    const { orderId } = order;
    if (!orderId) {
      return Promise.reject(new GatewayUnavailableError('The order has no checkout details.'));
    }
    return new Promise<GatewayOutcome>((resolve) => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      const done = (outcome: GatewayOutcome) => {
        root.unmount();
        container.remove();
        resolve(outcome);
      };
      root.render(<DevCheckoutDialog order={{ ...order, orderId }} onDone={done} />);
    });
  },
};
