import { useCallback, useRef, useState } from 'react';

import { env } from '@/app/configuration/env';
import { useRefreshPaymentStatus } from '@/hooks/use-registration-payment';
import { normalizeApiError } from '@/services/api/api-error';
import { type PaymentAttempt, paymentAttemptStore } from '@/services/payments/payment-attempt';
import { paymentService } from '@/services/payments/payment-service';
import {
  type OpenPaymentOrder,
  type PaymentOrder,
  type PaymentVerification,
} from '@/types/payments';

import { GatewayUnavailableError, paymentGateway } from './gateways';
import { type CheckoutNotice, formatAmount, sameCoupon } from './payment-model';

/**
 * `creating`: asking the backend for an order. `checkout`: the gateway window is open.
 * `verifying`: sending the gateway's result to the backend.
 */
export type CheckoutPhase = 'idle' | 'creating' | 'checkout' | 'verifying';

/** The current attempt, in React state and sessionStorage together. */
export function usePaymentAttempt(userId: string) {
  const [attempt, setAttemptState] = useState<PaymentAttempt | null>(() =>
    paymentAttemptStore.read(userId),
  );
  const setAttempt = useCallback((next: PaymentAttempt | null) => {
    if (next) paymentAttemptStore.write(next);
    else paymentAttemptStore.clear();
    setAttemptState(next);
  }, []);
  return { attempt, setAttempt };
}

/**
 * Runs one payment: backend order → gateway checkout → backend verification, then re-reads the
 * status from the backend. The browser never decides that the fee is paid and never sends an
 * amount. A ref blocks a second run while one is in progress (double clicks, Enter repeats), and
 * the attempt's idempotency key makes any repeated create-order return the same order.
 */
export function useCheckout(userId: string, setAttempt: (attempt: PaymentAttempt | null) => void) {
  const refresh = useRefreshPaymentStatus();
  const running = useRef(false);
  const [phase, setPhase] = useState<CheckoutPhase>('idle');
  const [notice, setNotice] = useState<CheckoutNotice | null>(null);
  const [order, setOrder] = useState<PaymentOrder | null>(null);
  const [verification, setVerification] = useState<PaymentVerification | null>(null);

  const start = useCallback(
    async (request: {
      couponCode: string | null;
      fresh: boolean;
      examCycleId: string | null;
      /** The failed or abandoned payment being retried. */
      retryPaymentId: string | null;
      /** The backend's unfinished order for this student, from the fee response. */
      openOrder: OpenPaymentOrder | null;
      /** The student confirmed replacing an open order priced with another coupon. */
      replaceOpenOrder?: boolean;
    }) => {
      if (running.current) return;
      running.current = true;
      setNotice(null);
      setVerification(null);
      setPhase('creating');
      try {
        // A retry after a failed payment needs a new order; otherwise reuse the open attempt.
        if (request.fresh) paymentAttemptStore.clear();
        const open = request.fresh ? null : request.openOrder;
        let attempt: PaymentAttempt;
        if (open && sameCoupon(open.couponCode, request.couponCode)) {
          // Continue the backend's open order, even one started in another tab or device:
          // its key returns the same order, so the student is never charged twice (M16).
          attempt = paymentAttemptStore.adopt(userId, open);
        } else if (open?.gatewayOrderCreated && !request.replaceOpenOrder) {
          // That order may already be paid in another window; a second one could charge twice.
          setNotice({
            kind: 'open-order',
            amount: formatAmount(open.amount, open.currency),
            couponCode: open.couponCode,
          });
          return;
        } else {
          attempt = paymentAttemptStore.begin(userId, request.couponCode);
        }
        setAttempt(attempt);

        let created: PaymentOrder;
        try {
          created = await paymentService.createOrder({
            couponCode: request.couponCode,
            idempotencyKey: attempt.idempotencyKey,
            examCycleId: request.examCycleId,
            retryPaymentId: request.retryPaymentId,
          });
        } catch (error: unknown) {
          const apiError = normalizeApiError(error);
          setNotice(
            apiError.kind === 'conflict'
              ? { kind: 'already-handled' }
              : { kind: 'order-failed', message: apiError.userMessage },
          );
          return;
        }
        attempt = { ...attempt, paymentId: created.paymentId };
        setAttempt(attempt);
        setOrder(created);

        if (!created.checkoutRequired) {
          // Nothing to pay in a checkout: follow the backend's status for this payment.
          setAttempt({ ...attempt, submitted: true });
          return;
        }

        setPhase('checkout');
        const outcome = await paymentGateway.open(created, { appName: env.appName });
        if (outcome.kind === 'dismissed') {
          setNotice({ kind: 'cancelled' });
          return;
        }
        if (outcome.kind === 'failed') {
          setNotice({ kind: 'declined' });
          return;
        }

        // From here the payment may have gone through: only the backend can say.
        attempt = { ...attempt, submitted: true };
        setAttempt(attempt);
        setPhase('verifying');
        try {
          const result = await paymentService.verifyPayment({
            paymentId: created.paymentId,
            ...outcome.result,
          });
          setVerification(result);
          // A failed payment is final: the next Pay Now starts a new order.
          if (result.paymentStatus === 'FAILED') setAttempt(null);
        } catch (error: unknown) {
          // Uncertain, not failed: the attempt stays "confirming" and its status is re-checked.
          setNotice({ kind: 'unconfirmed', message: normalizeApiError(error).userMessage });
        }
      } catch (error: unknown) {
        setNotice(
          error instanceof GatewayUnavailableError
            ? { kind: 'gateway-unavailable' }
            : { kind: 'order-failed', message: normalizeApiError(error).userMessage },
        );
      } finally {
        await refresh();
        setOrder(null);
        setPhase('idle');
        running.current = false;
      }
    },
    [refresh, setAttempt, userId],
  );

  return {
    phase,
    notice,
    order,
    verification,
    start,
    busy: phase !== 'idle',
    clearNotice: useCallback(() => setNotice(null), []),
  };
}
