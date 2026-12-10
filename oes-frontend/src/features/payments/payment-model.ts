import { type ApiError } from '@/services/api/api-error';
import { type PaymentAttempt } from '@/services/payments/payment-attempt';
import {
  type PaymentStatusDetails,
  type PaymentVerification,
  type RegistrationFee,
} from '@/types/payments';
import { type Status, type Tone } from '@/types/ui';

/**
 * What the page shows, derived only from backend answers (fee status, payment status, verify
 * response) plus whether this browser handed a payment to the backend for confirmation.
 *
 * `due`: unpaid, Pay Now. `confirming`: a submitted payment awaits the backend's final status;
 * no new payment may start. `paid`: the backend confirmed it. `failed`: the backend reported the
 * last payment failed; Retry Payment. `refunded`: the backend refunded the fee; no action.
 * `unknown`: a status the app doesn't know; no action.
 */
export type PaymentView = 'due' | 'confirming' | 'paid' | 'failed' | 'refunded' | 'unknown';

export function paymentView(input: {
  fee: RegistrationFee;
  attempt: PaymentAttempt | null;
  status: PaymentStatusDetails | undefined;
  verification: PaymentVerification | null;
}): PaymentView {
  const { fee, attempt, status, verification } = input;
  // A refund comes after the payment, so it outranks an earlier SUCCESS.
  if (fee.paymentStatus === 'REFUNDED') return 'refunded';
  const reported = [fee.paymentStatus, status?.paymentStatus, verification?.paymentStatus];
  if (reported.includes('SUCCESS')) return 'paid';
  const ended = (value: string | undefined) => value === 'FAILED' || value === 'ABANDONED';
  const attemptFailed = ended(status?.paymentStatus) || ended(verification?.paymentStatus);
  // Until the backend says otherwise, a submitted payment is unresolved: never a failure.
  if (attempt?.submitted && !attemptFailed) return 'confirming';
  if (attemptFailed || ended(fee.paymentStatus)) return 'failed';
  if (fee.paymentStatus === 'PENDING') return 'due';
  return 'unknown';
}

export const VIEW_TEXT: Readonly<
  Record<PaymentView, { label: string; tone: Tone; description: string }>
> = {
  due: {
    label: 'Payment pending',
    tone: 'warning',
    description: 'Pay the registration fee to activate your account and unlock your exams.',
  },
  confirming: {
    label: 'Confirming',
    tone: 'info',
    description:
      'We are confirming your payment with the payment provider. This can take a few minutes. Please do not pay again.',
  },
  refunded: {
    label: 'Refunded',
    tone: 'neutral',
    description:
      'Your registration fee was refunded. Contact support if you need to register again.',
  },
  paid: {
    label: 'Paid',
    tone: 'success',
    description: 'Your registration fee has been received.',
  },
  failed: {
    label: 'Payment failed',
    tone: 'error',
    description:
      'Your last payment did not go through or was not completed. Your registration details are kept.',
  },
  unknown: {
    label: 'Status unavailable',
    tone: 'neutral',
    description:
      'We cannot show your payment status right now. Please try again later or contact support.',
  },
};

/** Fraction digits the currency uses (2 for INR, 0 for JPY). */
function currencyDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/** "₹1,180.00" for (1180, 'INR'). The amount is shown exactly as the backend sent it. */
export function formatAmount(amount: number, currency: string, locale?: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** 1080 INR → 108000 paise, for gateways that take subunits. */
export function toMinorUnits(amount: number, currency: string): number {
  return Math.round(amount * 10 ** currencyDigits(currency));
}

export function formatPaymentTime(iso: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

/** "ACTIVE" → "Active", "PENDING_PAYMENT" → "Pending payment". */
export function formatAccountStatus(status: string): string {
  const words = status.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Longest coupon code accepted before asking the backend. */
export const COUPON_MAX_LENGTH = 64;

/** Client-side check before asking the backend; returns an error message or null. */
export function couponInputError(code: string): string | null {
  if (code === '') return 'Enter a coupon code.';
  if (code.length > COUPON_MAX_LENGTH) {
    return `A coupon code has at most ${COUPON_MAX_LENGTH} characters.`;
  }
  return null;
}

/**
 * Copy for the backend's coupon error codes (the backend message is never shown verbatim).
 * Codes are those proposed in docs/api-contracts/registration-payment.md.
 */
const COUPON_ERROR_TEXT: Readonly<Record<string, string>> = {
  COUPON_INVALID: 'This coupon code is not valid. Check the code and try again.',
  COUPON_NOT_FOUND: 'This coupon code is not valid. Check the code and try again.',
  COUPON_EXPIRED: 'This coupon has expired.',
  COUPON_NOT_ELIGIBLE: 'This coupon cannot be used for your registration.',
  COUPON_INELIGIBLE: 'This coupon cannot be used for your registration.',
  COUPON_EXHAUSTED: 'This coupon has reached its usage limit.',
  COUPON_USAGE_LIMIT_REACHED: 'This coupon has reached its usage limit.',
};

export function couponErrorText(error: ApiError): string {
  if (error.code && COUPON_ERROR_TEXT[error.code]) return COUPON_ERROR_TEXT[error.code] ?? '';
  if (error.kind === 'validation' || error.kind === 'notFound' || error.kind === 'conflict') {
    return 'This coupon code could not be applied. Check the code and try again.';
  }
  return error.userMessage;
}

/** Outcomes of a checkout that are not a backend verdict. None of them claims the fee is paid. */
export type CheckoutNotice =
  | { kind: 'cancelled' }
  | { kind: 'declined' }
  | { kind: 'gateway-unavailable' }
  | { kind: 'order-failed'; message: string }
  | { kind: 'already-handled' }
  | { kind: 'unconfirmed'; message: string }
  | { kind: 'open-order'; amount: string; couponCode: string | null };

/** Same coupon, ignoring case and spacing (the backend normalizes codes the same way). */
export function sameCoupon(a: string | null, b: string | null): boolean {
  return (a?.trim().toUpperCase() || null) === (b?.trim().toUpperCase() || null);
}

export function checkoutNoticeText(notice: CheckoutNotice): {
  status: Status;
  title: string;
  body: string;
} {
  switch (notice.kind) {
    case 'cancelled':
      return {
        status: 'info',
        title: 'Payment cancelled',
        body: 'You closed the payment window, so nothing was paid. You can pay whenever you are ready.',
      };
    case 'declined':
      return {
        status: 'error',
        title: 'Payment not completed',
        body: 'The payment was declined or failed. You can try again or use another payment method.',
      };
    case 'gateway-unavailable':
      return {
        status: 'error',
        title: 'Payment window unavailable',
        body: 'The payment window could not open. Check your connection and try again. You were not charged.',
      };
    case 'order-failed':
      return {
        status: 'error',
        title: 'Payment could not start',
        body: `${notice.message} You were not charged.`,
      };
    case 'already-handled':
      return {
        status: 'info',
        title: 'Payment already in progress or complete',
        body: 'A payment for your registration fee already exists. The latest status is shown here.',
      };
    case 'open-order':
      return {
        status: 'warning',
        title: 'A payment is already in progress',
        body: `A payment of ${notice.amount} (${notice.couponCode ? `coupon ${notice.couponCode}` : 'no coupon'}) was started, possibly in another tab or on another device. If you paid there, do not pay again: it can take a few minutes to confirm. To pay with the coupon now applied instead, start a new payment.`,
      };
    case 'unconfirmed':
      return {
        status: 'warning',
        title: 'We could not confirm your payment yet',
        body: `${notice.message} If money was taken, it will show here once confirmed. Check the status before paying again.`,
      };
  }
}
