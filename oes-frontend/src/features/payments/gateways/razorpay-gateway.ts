import { type PaymentOrder } from '@/types/payments';

import {
  type GatewayOutcome,
  GatewayUnavailableError,
  type PaymentGatewayAdapter,
} from './gateway-types';

/** Razorpay Standard Checkout script (official CDN). Allow it in the CSP when deploying. */
export const RAZORPAY_SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';

interface RazorpaySuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayOptions {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  handler: (response: RazorpaySuccess) => void;
  modal: { ondismiss: () => void; escape: boolean; confirm_close: boolean };
}

interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', listener: () => void): void;
}

type RazorpayConstructor = new (options: RazorpayOptions) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let scriptLoad: Promise<RazorpayConstructor> | undefined;

/** Loads checkout.js once; a failed load can be retried on the next attempt. */
export function loadRazorpay(): Promise<RazorpayConstructor> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  scriptLoad ??= new Promise<RazorpayConstructor>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = RAZORPAY_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      if (window.Razorpay) resolve(window.Razorpay);
      else reject(new GatewayUnavailableError('Razorpay checkout did not load.'));
    };
    script.onerror = () => {
      scriptLoad = undefined;
      script.remove();
      reject(new GatewayUnavailableError('Razorpay checkout could not be loaded.'));
    };
    document.head.appendChild(script);
  });
  return scriptLoad;
}

/**
 * Razorpay Standard Checkout: Razorpay's own window collects UPI, card, net-banking or wallet
 * details. Which methods appear is configured in the Razorpay account and the backend's order.
 * Only the public key id and the backend-created order id are used here.
 */
export const razorpayGateway: PaymentGatewayAdapter = {
  async open(order: PaymentOrder, context: { appName: string }): Promise<GatewayOutcome> {
    if (order.checkout.provider !== 'razorpay') {
      throw new GatewayUnavailableError('This order is not a Razorpay order.');
    }
    const { keyId, providerOrderId } = order.checkout;
    const Razorpay = await loadRazorpay();

    return new Promise<GatewayOutcome>((resolve) => {
      let failedAttempt = false;
      const checkout = new Razorpay({
        key: keyId,
        order_id: providerOrderId,
        amount: order.amount.amountMinor,
        currency: order.amount.currency,
        name: context.appName,
        description: 'Registration fee',
        // Forwarded to the backend for signature verification; never treated as paid here.
        handler: (response) => {
          resolve({
            kind: 'completed',
            result: {
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_signature: response.razorpay_signature,
            },
          });
        },
        modal: {
          ondismiss: () => {
            resolve(failedAttempt ? { kind: 'failed' } : { kind: 'dismissed' });
          },
          escape: true,
          confirm_close: true,
        },
      });
      // Razorpay keeps its window open after a decline so the student can try another method.
      checkout.on('payment.failed', () => {
        failedAttempt = true;
      });
      checkout.open();
    });
  },
};
