import { type ApiError } from '@/services/api/api-error';
import {
  type AdminPaymentStatus,
  type Coded,
  type PaymentRefundStatus,
  type RefundStatus,
} from '@/types/admin-payments';
import { type Tone } from '@/types/ui';

/* Display wording for backend codes, and quick checks for the refund form. */

export interface CodeText {
  label: string;
  tone: Tone;
}

export const PAYMENT_STATUS_TEXT: Readonly<Record<AdminPaymentStatus, CodeText>> = {
  PENDING: { label: 'Pending', tone: 'info' },
  SUCCESS: { label: 'Successful', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'error' },
  ABANDONED: { label: 'Abandoned', tone: 'warning' },
  PARTIALLY_REFUNDED: { label: 'Partially refunded', tone: 'neutral' },
  REFUNDED: { label: 'Refunded', tone: 'neutral' },
};

export const PAYMENT_REFUND_STATUS_TEXT: Readonly<Record<PaymentRefundStatus, CodeText>> = {
  NOT_APPLICABLE: { label: 'Not applicable', tone: 'neutral' },
  NOT_REFUNDED: { label: 'Not refunded', tone: 'neutral' },
  PARTIALLY_REFUNDED: { label: 'Partially refunded', tone: 'warning' },
  REFUNDED: { label: 'Refunded', tone: 'success' },
};

export const REFUND_STATUS_TEXT: Readonly<Record<RefundStatus, CodeText>> = {
  PENDING: { label: 'Processing', tone: 'info' },
  SUCCESS: { label: 'Refunded', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'error' },
};

export const PAYMENT_STATUS_OPTIONS = (
  Object.keys(PAYMENT_STATUS_TEXT) as AdminPaymentStatus[]
).map((value) => ({ value, label: PAYMENT_STATUS_TEXT[value].label }));

export const REFUND_STATUS_OPTIONS = (
  Object.keys(PAYMENT_REFUND_STATUS_TEXT) as PaymentRefundStatus[]
).map((value) => ({ value, label: PAYMENT_REFUND_STATUS_TEXT[value].label }));

export function humanize(code: string): string {
  const words = code.toLowerCase().replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function codeText<T extends string>(
  value: Coded<T>,
  table: Readonly<Record<T, CodeText>>,
): CodeText {
  return value.known ? table[value.known] : { label: humanize(value.raw), tone: 'neutral' };
}

export const NOT_AVAILABLE = 'Not available';

export function formatMoney(amount: number | null, currency: string, locale?: string): string {
  if (amount === null) return NOT_AVAILABLE;
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function formatDateTime(iso: string | null, locale?: string): string {
  if (!iso) return NOT_AVAILABLE;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

/* ---------- Refund form ---------- */

export const REFUND_REASON_MAX = 500;
export const REFUND_REASON_MIN = 5;

export interface RefundFormErrors {
  amount?: string;
  reason?: string;
}

/**
 * Positive, at most two decimals, and not above the refundable balance the backend reported.
 * The backend re-checks the balance (including concurrent refunds) and is the authority.
 */
export function validateRefund(
  form: { amount: string; reason: string },
  refundableBalance: number | null,
): RefundFormErrors {
  const errors: RefundFormErrors = {};
  const text = form.amount.trim();
  if (text === '') errors.amount = 'Enter the amount to refund.';
  else if (!/^\d+(\.\d{1,2})?$/.test(text) || Number(text) <= 0) {
    errors.amount = 'Enter an amount greater than 0, with at most two decimals.';
  } else if (refundableBalance !== null && Number(text) > refundableBalance) {
    errors.amount = 'The amount cannot be more than the refundable balance.';
  }
  const reason = form.reason.trim();
  if (reason === '') errors.reason = 'Enter the reason for the refund.';
  else if (reason.length < REFUND_REASON_MIN) {
    errors.reason = `Describe the reason in at least ${String(REFUND_REASON_MIN)} characters.`;
  } else if (reason.length > REFUND_REASON_MAX) {
    errors.reason = `Keep the reason under ${String(REFUND_REASON_MAX)} characters.`;
  }
  return errors;
}

/** The ticket's refund errors, worded for the admin. */
export function refundErrorText(error: ApiError): { text: string; uncertain: boolean } {
  if (error.status === 502 || error.kind === 'network' || error.kind === 'timeout') {
    return {
      text: 'The payment gateway did not confirm the request. The refund may still be processing: check the payment before trying again. Trying again with this form is safe and will not create a second refund.',
      uncertain: true,
    };
  }
  switch (error.kind) {
    case 'conflict':
      return {
        text: 'This refund cannot be made: the payment is not eligible, the refundable balance is too low, or the same refund was already requested. The payment has been refreshed.',
        uncertain: false,
      };
    case 'validation':
      return { text: 'Check the amount and the reason, then try again.', uncertain: false };
    case 'forbidden':
      return { text: 'You do not have permission to issue refunds.', uncertain: false };
    case 'notFound':
      return { text: 'This payment could not be found.', uncertain: false };
    default:
      return { text: `The refund could not be requested. ${error.userMessage}`, uncertain: true };
  }
}

/* ---------- Revenue report ---------- */

function isoDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The calendar month containing `today`, and the month before it. */
export function monthRanges(today = new Date()) {
  const thisMonth = {
    from: isoDay(new Date(today.getFullYear(), today.getMonth(), 1)),
    to: isoDay(today),
  };
  const lastMonth = {
    from: isoDay(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
    to: isoDay(new Date(today.getFullYear(), today.getMonth(), 0)),
  };
  return { thisMonth, lastMonth, today: isoDay(today) };
}
