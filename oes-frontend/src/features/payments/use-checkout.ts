import { useCallback, useRef, useState } from 'react';

import { env } from '@/app/configuration/env';
import { useRefreshPaymentStatus } from '@/hooks/use-registration-payment';
import { normalizeApiError } from '@/services/api/api-error';
import { paymentService } from '@/services/payments/payment-service';

import { GATEWAYS, GatewayUnavailableError } from './gateways';

/**
 * `creating`: asking the backend for an order. `checkout`: the gateway is open.
 * `verifying`: sending the gateway's result to the backend. `redirecting`: leaving for a hosted
 * checkout page.
 */
export type CheckoutPhase = 'idle' | 'creating' | 'checkout' | 'verifying' | 'redirecting';

export type CheckoutNotice =
  | { kind: 'cancelled' }
  | { kind: 'declined' }
  | { kind: 'order-failed'; message: string }
  | { kind: 'verify-failed'; message: string }
  | { kind: 'gateway-unavailable' };

/**
 * Runs one payment attempt: backend order → gateway checkout → backend verification, then
 * always re-reads the status from the backend. The browser never decides that the fee is paid.
 * A ref blocks a second attempt while one is running (double clicks, Enter key repeats).
 */
export function useCheckout() {
  const refresh = useRefreshPaymentStatus();
  const running = useRef(false);
  const [phase, setPhase] = useState<CheckoutPhase>('idle');
  const [notice, setNotice] = useState<CheckoutNotice | null>(null);

  const start = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setNotice(null);
    setPhase('creating');
    let leaving = false;
    try {
      let order;
      try {
        order = await paymentService.createRegistrationOrder(crypto.randomUUID());
      } catch (error: unknown) {
        setNotice({ kind: 'order-failed', message: normalizeApiError(error).userMessage });
        return;
      }

      setPhase('checkout');
      const outcome = await GATEWAYS[order.checkout.provider].open(order, {
        appName: env.appName,
      });

      if (outcome.kind === 'redirected') {
        leaving = true;
        setPhase('redirecting');
        return;
      }
      if (outcome.kind === 'dismissed') {
        setNotice({ kind: 'cancelled' });
        return;
      }
      if (outcome.kind === 'failed') {
        setNotice({ kind: 'declined' });
        return;
      }

      setPhase('verifying');
      try {
        await paymentService.verifyRegistrationOrder(order.orderId, outcome.result);
      } catch (error: unknown) {
        setNotice({ kind: 'verify-failed', message: normalizeApiError(error).userMessage });
      }
    } catch (error: unknown) {
      setNotice(
        error instanceof GatewayUnavailableError
          ? { kind: 'gateway-unavailable' }
          : { kind: 'order-failed', message: normalizeApiError(error).userMessage },
      );
    } finally {
      if (!leaving) {
        await refresh();
        setPhase('idle');
        running.current = false;
      }
    }
  }, [refresh]);

  return { phase, notice, start, busy: phase !== 'idle', clearNotice: () => setNotice(null) };
}
