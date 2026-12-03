import { type PaymentOrder } from '@/types/payments';

import {
  type GatewayOutcome,
  GatewayUnavailableError,
  type PaymentGatewayAdapter,
} from './gateway-types';

/** The browser navigation, injectable for tests. */
export const browserNavigation = {
  assign(url: string): void {
    window.location.assign(url);
  },
};

/**
 * Hosted checkout page (e.g. PayU, Stripe Checkout): the student is sent to the provider's page
 * and comes back to the payment page, which asks the backend for the status. The return itself
 * proves nothing. Only https URLs from the backend's order are followed.
 */
export const redirectGateway: PaymentGatewayAdapter = {
  open(order: PaymentOrder): Promise<GatewayOutcome> {
    if (order.checkout.provider !== 'redirect') {
      return Promise.reject(new GatewayUnavailableError('This order has no hosted checkout page.'));
    }
    let url: URL;
    try {
      url = new URL(order.checkout.url);
    } catch {
      return Promise.reject(new GatewayUnavailableError('The checkout address is not valid.'));
    }
    if (url.protocol !== 'https:') {
      return Promise.reject(new GatewayUnavailableError('The checkout address is not secure.'));
    }
    browserNavigation.assign(url.href);
    return Promise.resolve({ kind: 'redirected' });
  },
};
