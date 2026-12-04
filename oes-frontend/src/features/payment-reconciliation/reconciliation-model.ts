import { type ApiError } from '@/services/api/api-error';
import {
  type Coded,
  type InvestigationStatus,
  type Mismatch,
  type MismatchType,
  type PaymentRecordStatus,
  type ReconciliationRunStatus,
} from '@/types/payment-reconciliation';
import { type Tone } from '@/types/ui';

/*
 * Display wording for the backend's codes. Nothing here decides a status, adds up totals or
 * judges a transaction: unknown codes are shown by name with a neutral tone.
 */

export interface CodeText {
  label: string;
  tone: Tone;
}

export const RUN_STATUS_TEXT: Readonly<Record<ReconciliationRunStatus, CodeText>> = {
  SUCCESS: { label: 'Completed', tone: 'success' },
  PARTIAL: { label: 'Partially completed', tone: 'warning' },
  FAILED: { label: 'Failed', tone: 'error' },
  IN_PROGRESS: { label: 'In progress', tone: 'info' },
};

export const MISMATCH_TYPE_TEXT: Readonly<Record<MismatchType, CodeText>> = {
  MISSING_TRANSACTION: { label: 'Missing transaction', tone: 'error' },
  AMOUNT_MISMATCH: { label: 'Amount mismatch', tone: 'warning' },
  DUPLICATE: { label: 'Duplicate record', tone: 'warning' },
  STATUS_MISMATCH: { label: 'Status mismatch', tone: 'info' },
  SETTLEMENT_MISMATCH: { label: 'Settlement discrepancy', tone: 'warning' },
};

export const INVESTIGATION_TEXT: Readonly<Record<InvestigationStatus, CodeText>> = {
  OPEN: { label: 'Open', tone: 'error' },
  UNDER_REVIEW: { label: 'Under review', tone: 'warning' },
  RESOLVED: { label: 'Resolved', tone: 'success' },
};

export const PAYMENT_STATUS_TEXT: Readonly<Record<PaymentRecordStatus, CodeText>> = {
  PENDING: { label: 'Pending', tone: 'info' },
  SUCCESS: { label: 'Successful', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'error' },
  REFUNDED: { label: 'Refunded', tone: 'neutral' },
};

/** "UNDER_REVIEW" → "Under review". */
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

/** A mismatch is unresolved unless the backend says RESOLVED (unknown status = unresolved). */
export function isUnresolved(mismatch: Mismatch): boolean {
  return mismatch.investigationStatus?.known !== 'RESOLVED';
}

export const NOT_AVAILABLE = 'Not available';

export function formatCount(value: number | null, locale?: string): string {
  return value === null ? NOT_AVAILABLE : new Intl.NumberFormat(locale).format(value);
}

export function formatMoney(amount: number | null, currency: string | null, locale?: string) {
  if (amount === null) return NOT_AVAILABLE;
  if (!currency) return new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).format(amount);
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

/** Date-only values ("2026-12-03") are shown as that calendar day in every time zone. */
function formatPeriodPoint(value: string, locale?: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(`${value}T00:00:00Z`),
    );
  }
  const time = Date.parse(value);
  return Number.isNaN(time) ? value : formatDateTime(value, locale);
}

export function formatPeriod(start: string | null, end: string | null, locale?: string): string {
  if (!start && !end) return NOT_AVAILABLE;
  if (start && end)
    return `${formatPeriodPoint(start, locale)} – ${formatPeriodPoint(end, locale)}`;
  return start
    ? `From ${formatPeriodPoint(start, locale)}`
    : `Until ${formatPeriodPoint(end ?? '', locale)}`;
}

/** Where a missing transaction is missing from, as the backend stated it. */
export function missingFromText(missingFrom: string | null): string | null {
  if (!missingFrom) return null;
  const side = missingFrom.toUpperCase();
  if (side === 'INTERNAL') return 'Not found in OES payment records';
  if (side === 'GATEWAY') return 'Not found in gateway records';
  return `Missing from ${humanize(missingFrom).toLowerCase()}`;
}

/** Copy for a failed run request. A conflict means a run is already going. */
export function runRequestErrorText(error: ApiError): string {
  if (error.kind === 'conflict') {
    return 'A reconciliation is already running. Wait for it to finish, then check the results.';
  }
  if (error.kind === 'forbidden') {
    return 'You do not have permission to run a reconciliation.';
  }
  if (error.kind === 'rateLimited') {
    return 'A reconciliation was requested too recently. Try again in a few minutes.';
  }
  return `The reconciliation could not be started. ${error.userMessage}`;
}

/** Copy for a failed read. */
export function loadErrorText(error: ApiError, what: string): string {
  if (error.kind === 'forbidden') return `You do not have permission to view ${what}.`;
  if (error.kind === 'notFound') return `The ${what} could not be found.`;
  return `The ${what} could not be loaded. ${error.userMessage}`;
}
