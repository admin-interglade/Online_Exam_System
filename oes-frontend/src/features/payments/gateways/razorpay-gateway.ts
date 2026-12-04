import { type PaymentOrder } from '@/types/payments';

import { toMinorUnits } from '../payment-model';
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
  razorpay_signature?: string;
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
 * details (which methods appear is configured in the Razorpay account). Only the public key and
 * the backend-created order are used here; the order fixes the amount charged.
 */
export const razorpayGateway: PaymentGatewayAdapter = {
  async open(order: PaymentOrder, context: { appName: string }): Promise<GatewayOutcome> {
    const { orderId, gatewayKey } = order;
    if (!orderId || !gatewayKey) {
      throw new GatewayUnavailableError('The order has no checkout details.');
    }
    const Razorpay = await loadRazorpay();

    return new Promise<GatewayOutcome>((resolve) => {
      let failedAttempt = false;
      const checkout = new Razorpay({
        key: gatewayKey,
        order_id: orderId,
        // Razorpay expects subunits (paise); display only, the order defines the charge.
        amount: toMinorUnits(order.amount, order.currency),
        currency: order.currency,
        name: context.appName,
        description: 'Registration fee',
        // Forwarded to the backend for signature verification; never treated as paid here.
        handler: (response) => {
          resolve({
            kind: 'completed',
            result: {
              gatewayOrderId: response.razorpay_order_id,
              gatewayPaymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature ?? null,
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
