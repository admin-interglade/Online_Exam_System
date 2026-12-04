import { type ApiError } from '@/services/api/api-error';
import { type PaymentHistoryStatus } from '@/types/payments';
import { type Tone } from '@/types/ui';

/** Display wording for the backend's payment statuses. Nothing here decides a status. */
export const HISTORY_STATUS_TEXT: Readonly<
  Record<PaymentHistoryStatus, { label: string; tone: Tone }>
> = {
  PENDING: { label: 'Pending', tone: 'info' },
  SUCCESS: { label: 'Successful', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'error' },
  REFUNDED: { label: 'Refunded', tone: 'neutral' },
  UNKNOWN: { label: 'Status unavailable', tone: 'neutral' },
};

/** Why a row has no Download Receipt button. */
export function receiptUnavailableText(status: PaymentHistoryStatus): string {
  switch (status) {
    case 'SUCCESS':
      return 'Receipt being prepared';
    case 'PENDING':
      return 'Available once confirmed';
    case 'REFUNDED':
      return 'No receipt available';
    case 'FAILED':
    case 'UNKNOWN':
      return 'No receipt';
  }
}

/** The ticket's receipt responses, worded for the student. */
export function receiptErrorText(error: ApiError): string {
  switch (error.kind) {
    case 'conflict':
      return 'Your receipt is still being prepared. Please try again in a few minutes.';
    case 'notFound':
      return 'We could not find a receipt for this payment.';
    case 'forbidden':
      return 'You can only download receipts for your own payments.';
    default:
      return `The receipt could not be downloaded. ${error.userMessage}`;
  }
}

export function resendErrorText(error: ApiError): string {
  if (error.kind === 'rateLimited') {
    return error.retryAfterSeconds
      ? `Too many requests. Try again in ${String(Math.ceil(error.retryAfterSeconds / 60))} minute(s).`
      : 'Too many requests. Please wait a few minutes and try again.';
  }
  if (error.kind === 'validation' && error.fieldErrors.some((item) => item.field === 'email')) {
    return 'Enter a valid email address.';
  }
  if (error.kind === 'conflict') {
    return 'Your receipt is still being prepared. You will receive it by email once it is ready.';
  }
  if (error.kind === 'notFound') return 'We could not find a receipt for this payment.';
  return `The receipt could not be sent. ${error.userMessage}`;
}
