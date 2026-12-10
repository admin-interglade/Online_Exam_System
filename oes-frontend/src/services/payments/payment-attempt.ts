import { type OpenPaymentOrder } from '@/types/payments';

/**
 * The student's current payment attempt, kept in sessionStorage so a refresh or browser back
 * neither loses track of a payment nor creates a second one.
 *
 * sessionStorage is per tab, so it is only a cache: the backend's open order (in the fee
 * response) is the source of truth, and `adopt` takes it over in any tab or device (M16).
 *
 *
 * - The idempotency key is created once per attempt and reused for every create-order retry,
 *   so the backend returns the same order instead of charging twice.
 * - Once the gateway reports a payment (`submitted`), the page shows "confirming" and checks the
 *   backend status until it is final; it never offers Pay Now again in that state.
 *
 * Holds identifiers only (OES payment id, idempotency key, coupon code): no amounts, gateway
 * signatures or card data. Scoped to the signed-in user, so another account in the same tab
 * never sees it.
 */
export interface PaymentAttempt {
  userId: string;
  idempotencyKey: string;
  /** The coupon the order was requested with; a different coupon starts a new attempt. */
  couponCode: string | null;
  /** Set once the backend created the order. */
  paymentId: string | null;
  /** True once the gateway reported a payment that the backend has not yet confirmed. */
  submitted: boolean;
}

const STORAGE_KEY = 'oes.registration-payment-attempt';

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function isAttempt(value: unknown): value is PaymentAttempt {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.userId === 'string' &&
    typeof record.idempotencyKey === 'string' &&
    (record.couponCode === null || typeof record.couponCode === 'string') &&
    (record.paymentId === null || typeof record.paymentId === 'string') &&
    typeof record.submitted === 'boolean'
  );
}

export const paymentAttemptStore = {
  read(userId: string): PaymentAttempt | null {
    try {
      const parsed: unknown = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? 'null');
      return isAttempt(parsed) && parsed.userId === userId ? parsed : null;
    } catch {
      return null;
    }
  },

  write(attempt: PaymentAttempt): void {
    try {
      storage()?.setItem(STORAGE_KEY, JSON.stringify(attempt));
    } catch {
      // Storage full or blocked: the backend's idempotency still guards repeated clicks.
    }
  },

  clear(): void {
    try {
      storage()?.removeItem(STORAGE_KEY);
    } catch {
      // Nothing to clear.
    }
  },

  /**
   * Continue the backend's open order (started in this or another tab or device): the same
   * idempotency key makes create-order return that order instead of a second one.
   */
  adopt(userId: string, open: OpenPaymentOrder): PaymentAttempt {
    const current = this.read(userId);
    const attempt: PaymentAttempt = {
      userId,
      idempotencyKey: open.idempotencyKey,
      couponCode: open.couponCode,
      paymentId: open.paymentId,
      submitted: current?.idempotencyKey === open.idempotencyKey ? current.submitted : false,
    };
    this.write(attempt);
    return attempt;
  },

  /** The attempt to use for Pay Now: the unfinished one for the same coupon, or a new one. */
  begin(userId: string, couponCode: string | null): PaymentAttempt {
    const current = this.read(userId);
    if (current && !current.submitted && current.couponCode === couponCode) return current;
    const attempt: PaymentAttempt = {
      userId,
      idempotencyKey: crypto.randomUUID(),
      couponCode,
      paymentId: null,
      submitted: false,
    };
    this.write(attempt);
    return attempt;
  },
};
