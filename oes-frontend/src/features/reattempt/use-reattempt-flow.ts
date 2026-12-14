import { useCallback, useRef, useState } from 'react';

import { env } from '@/app/configuration/env';
import {
  useCreateReattemptOrder,
  useRefreshReattempt,
  useRegisterReattempt,
} from '@/hooks/use-reattempt';
import { type ApiError, normalizeApiError } from '@/services/api/api-error';
import {
  type GatewayCheckoutOutcome,
  loadPaymentGateway,
  type PaymentGatewayPort,
} from '@/services/payments/gateway-port';
import { paymentService } from '@/services/payments/payment-service';
import {
  REATTEMPT_NOT_ELIGIBLE_CODE,
  REGISTRATION_CLOSED_CODE,
  REGISTRATION_NOT_PAYABLE_CODE,
} from '@/services/reattempt/reattempt-service';
import { type ReattemptPayment, type ReattemptRegistration } from '@/types/reattempt';
import { logger } from '@/utils/logger';

import { newIdempotencyKey } from './reattempt-model';

/** `creating`: asking the server. `checkout`: the gateway window is open. `verifying`: sending its report. */
export type FlowPhase = 'idle' | 'registering' | 'checkout' | 'verifying';

export type FlowNotice =
  | 'cancelled'
  | 'declined'
  | 'unconfirmed'
  | 'gatewayUnavailable'
  | 'notEligible'
  | 'closed'
  | 'notPayable'
  | 'registerError';

/** Errors where the server decided: a retry with the same key would get the same answer. */
const isDecided = (error: ApiError) =>
  error.status === 409 || error.status === 400 || error.status === 404;

/**
 * Registers for the next attempt and, for a paid one, runs the existing payment checkout:
 * register -> gateway window -> server verification -> the registration status is re-read until
 * the server says REGISTERED. The browser never decides that anything is paid or registered.
 *
 * One `Idempotency-Key` is made per click-intent (per exam) and reused until the server answers,
 * so a retry after a lost response returns the same registration. A ref blocks a second run while
 * one is in progress (double click, Enter repeat).
 */
export function useReattemptFlow() {
  const { mutateAsync: registerAsync } = useRegisterReattempt();
  const { mutateAsync: orderAsync } = useCreateReattemptOrder();
  const refreshAll = useRefreshReattempt();
  const running = useRef(false);
  const intent = useRef<{ examId: string; key: string } | null>(null);
  const [phase, setPhase] = useState<FlowPhase>('idle');
  const [notice, setNotice] = useState<FlowNotice | null>(null);
  const [registered, setRegistered] = useState<ReattemptRegistration | null>(null);
  /** True once a payment was reported to the server: the status is polled until it settles. */
  const [awaiting, setAwaiting] = useState(false);

  const runCheckout = useCallback(async (payment: ReattemptPayment) => {
    if (!payment.checkoutRequired) {
      // Nothing to pay in a window: the server reconciles it and the status poll shows the result.
      setAwaiting(true);
      return;
    }
    setPhase('checkout');
    let gateway: PaymentGatewayPort;
    try {
      gateway = await loadPaymentGateway();
    } catch (error: unknown) {
      logger.warn('Payment gateway unavailable', { error });
      setNotice('gatewayUnavailable');
      return;
    }
    let outcome: GatewayCheckoutOutcome;
    try {
      outcome = await gateway.open(
        {
          paymentId: payment.paymentId,
          orderId: payment.orderId,
          amount: payment.amount,
          currency: payment.currency,
          gatewayKey: payment.gatewayKey,
          checkoutRequired: true,
        },
        { appName: env.appName },
      );
    } catch (error: unknown) {
      logger.warn('Payment checkout could not open', { error });
      setNotice('gatewayUnavailable');
      return;
    }
    if (outcome.kind === 'dismissed') {
      setNotice('cancelled');
      return;
    }
    if (outcome.kind === 'failed') {
      setNotice('declined');
      return;
    }
    // From here the payment may have gone through: only the server can say.
    setAwaiting(true);
    setPhase('verifying');
    try {
      await paymentService.verifyPayment({ paymentId: payment.paymentId, ...outcome.result });
    } catch (error: unknown) {
      logger.warn('Payment verification was not confirmed', { error });
      setNotice('unconfirmed');
    }
  }, []);

  const guarded = useCallback(
    async (work: () => Promise<void>) => {
      if (running.current) return;
      running.current = true;
      setNotice(null);
      try {
        await work();
      } finally {
        await refreshAll();
        setPhase('idle');
        running.current = false;
      }
    },
    [refreshAll],
  );

  const handleError = useCallback((error: unknown) => {
    const apiError = normalizeApiError(error);
    if (isDecided(apiError)) intent.current = null;
    if (apiError.code === REATTEMPT_NOT_ELIGIBLE_CODE) setNotice('notEligible');
    else if (apiError.code === REGISTRATION_CLOSED_CODE) setNotice('closed');
    else if (apiError.code === REGISTRATION_NOT_PAYABLE_CODE) setNotice('notPayable');
    else setNotice('registerError');
  }, []);

  /** "Register for Next Attempt": registers, then pays when the server says a fee is due. */
  const register = useCallback(
    (examId: string) =>
      guarded(async () => {
        setPhase('registering');
        const current =
          intent.current?.examId === examId ? intent.current : { examId, key: newIdempotencyKey() };
        intent.current = current;
        let result: ReattemptRegistration;
        try {
          result = await registerAsync({ examId, idempotencyKey: current.key });
        } catch (error: unknown) {
          handleError(error);
          return;
        }
        intent.current = null;
        setRegistered(result);
        if (result.paymentRequired && result.status !== 'REGISTERED' && result.payment) {
          await runCheckout(result.payment);
        }
      }),
    [guarded, handleError, registerAsync, runCheckout],
  );

  /** Continue or retry the payment of an unpaid registration: a new order, then the checkout. */
  const pay = useCallback(
    (examId: string) =>
      guarded(async () => {
        setPhase('registering');
        try {
          const order = await orderAsync(examId);
          await runCheckout(order.payment);
        } catch (error: unknown) {
          handleError(error);
        }
      }),
    [guarded, handleError, orderAsync, runCheckout],
  );

  return {
    phase,
    busy: phase !== 'idle',
    notice,
    registered,
    awaiting,
    register,
    pay,
    dismissNotice: useCallback(() => setNotice(null), []),
    /** Stops polling once the server's status is final. */
    settle: useCallback(() => setAwaiting(false), []),
  };
}
