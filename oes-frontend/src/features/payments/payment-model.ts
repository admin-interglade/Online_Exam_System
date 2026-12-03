import {
  type PaymentMoney,
  type PaymentTransaction,
  type RegistrationPayment,
  type RegistrationPaymentStatus,
} from '@/types/payments';
import { type Tone } from '@/types/ui';

import { type CheckoutNotice } from './use-checkout';

interface StatusText {
  label: string;
  tone: Tone;
  description: string;
}

/** Display wording for the backend's status. Nothing here decides a status. */
export const PAYMENT_STATUS_TEXT: Readonly<Record<RegistrationPaymentStatus, StatusText>> = {
  DUE: {
    label: 'Payment due',
    tone: 'warning',
    description: 'Pay the registration fee to activate your account.',
  },
  PENDING: {
    label: 'Confirming',
    tone: 'info',
    description: 'We are confirming your payment with the bank. This can take a few minutes.',
  },
  PAID: { label: 'Paid', tone: 'success', description: 'Your registration fee has been received.' },
  FAILED: {
    label: 'Failed',
    tone: 'error',
    description: 'Your last payment did not go through. No fee was taken for it.',
  },
  REFUNDED: {
    label: 'Refunded',
    tone: 'neutral',
    description: 'Your registration fee was refunded.',
  },
  PARTIALLY_REFUNDED: {
    label: 'Partially refunded',
    tone: 'neutral',
    description: 'Part of your registration fee was refunded.',
  },
  SPONSORED: {
    label: 'Sponsored',
    tone: 'success',
    description: 'Your registration fee is paid by your school. You do not need to pay.',
  },
  EXEMPT: {
    label: 'Not required',
    tone: 'success',
    description: 'You do not need to pay a registration fee.',
  },
};

export const TRANSACTION_STATUS_LABELS: Readonly<Record<PaymentTransaction['status'], string>> = {
  CREATED: 'Started',
  PENDING: 'Confirming',
  SUCCEEDED: 'Successful',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  PARTIALLY_REFUNDED: 'Partially refunded',
  REFUNDED: 'Refunded',
};

/**
 * Pay Now appears only when the backend allows a payment (`canPay`) for a fee that is due, or
 * after a failure when a retry is allowed. Paid, confirming, sponsored and exempt never show it.
 */
export function payAction(payment: RegistrationPayment): 'pay' | 'retry' | null {
  if (!payment.canPay) return null;
  if (payment.status === 'DUE') return 'pay';
  if (payment.status === 'FAILED' && payment.retryAllowed) return 'retry';
  return null;
}

/** "₹499.00" for { amountMinor: 49900, currency: 'INR' }. */
export function formatPaymentMoney(money: PaymentMoney, locale?: string): string {
  try {
    const format = new Intl.NumberFormat(locale, { style: 'currency', currency: money.currency });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    return format.format(money.amountMinor / 10 ** digits);
  } catch {
    return `${(money.amountMinor / 100).toFixed(2)} ${money.currency}`;
  }
}

export function formatPaymentTime(iso: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

/** A receipt link the page may open: an in-app path or an https URL. */
export function receiptLink(url: string | null): { href: string; external: boolean } | null {
  if (!url) return null;
  if (url.startsWith('/') && !url.startsWith('//') && !url.includes('\\')) {
    return { href: url, external: false };
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? { href: parsed.href, external: true } : null;
  } catch {
    return null;
  }
}

/** One message per checkout outcome. None of them claims the fee is paid. */
export function checkoutNoticeText(notice: CheckoutNotice): {
  status: 'info' | 'warning' | 'error';
  title: string;
  body: string;
} {
  switch (notice.kind) {
    case 'cancelled':
      return {
        status: 'info',
        title: 'Payment cancelled',
        body: 'You closed the payment window, so nothing was paid. You can try again whenever you are ready.',
      };
    case 'declined':
      return {
        status: 'error',
        title: 'Payment not completed',
        body: 'The payment was declined or failed. No fee was taken. You can try again or use another payment method.',
      };
    case 'gateway-unavailable':
      return {
        status: 'error',
        title: 'Payment window unavailable',
        body: 'The payment window could not open. Check your connection and try again.',
      };
    case 'verify-failed':
      return {
        status: 'warning',
        title: 'We could not confirm your payment yet',
        body: `${notice.message} If money was taken, it will show here once confirmed. Check the status before paying again.`,
      };
    case 'order-failed':
      return {
        status: 'error',
        title: 'Payment could not start',
        body: `${notice.message} You were not charged.`,
      };
  }
}
