import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { PAYMENT_ENDPOINTS } from '@/services/endpoints';
import {
  type PaymentHistoryItem,
  type PaymentHistoryPage,
  type PaymentHistoryStatus,
  type ReceiptFile,
} from '@/types/payments';

type UnknownRecord = Record<string, unknown>;

export const PAYMENT_HISTORY_QUERY_KEY = ['student', 'payments', 'history'] as const;

export function paymentHistoryQueryKey(page: number, limit: number) {
  return [...PAYMENT_HISTORY_QUERY_KEY, { page, limit }] as const;
}

const STATUSES: readonly PaymentHistoryStatus[] = ['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED'];

class ShapeError extends Error {}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function amount(value: unknown): number | null {
  const parsed =
    typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function readPayment(value: unknown): PaymentHistoryItem {
  if (!isRecord(value)) throw new ShapeError();
  const paymentId = text(value.paymentId);
  const total = amount(value.amount);
  const currency = text(value.currency)?.toUpperCase() ?? null;
  if (!paymentId || total === null || !currency || !/^[A-Z]{3}$/.test(currency)) {
    throw new ShapeError();
  }
  const date = text(value.paymentDate);
  return {
    paymentId,
    receiptNumber: text(value.receiptNumber),
    amount: total,
    currency,
    status: STATUSES.find((status) => status === value.status) ?? 'UNKNOWN',
    paymentDate: date && !Number.isNaN(Date.parse(date)) ? date : null,
    // Only an explicit true offers a download; a receipt is only ever for a verified payment.
    receiptAvailable: value.receiptAvailable === true && value.status === 'SUCCESS',
  };
}

/** `{ data: { payments, pagination: { page, limit, total } } }`, order kept as sent. */
export function parsePaymentHistory(
  payload: unknown,
  requested: { page: number; limit: number },
): PaymentHistoryPage {
  try {
    const data = isRecord(payload) && isRecord(payload.data) ? payload.data : null;
    if (!data || !Array.isArray(data.payments)) throw new ShapeError();
    const pagination = isRecord(data.pagination) ? data.pagination : {};
    const payments = data.payments.map(readPayment);
    return {
      payments,
      pagination: {
        page: count(pagination.page) ?? requested.page,
        limit: count(pagination.limit) || requested.limit,
        total: count(pagination.total) ?? payments.length,
      },
    };
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: 'Unexpected payment history response shape' });
    }
    throw error;
  }
}

/** A safe download name: the receipt number (or payment id) with anything unusual replaced. */
export function receiptFileName(item: { paymentId: string; receiptNumber: string | null }): string {
  const base = (item.receiptNumber ?? item.paymentId).replace(/[^A-Za-z0-9._-]+/g, '-');
  return `receipt-${base}.pdf`;
}

/**
 * Payment history and receipts. The backend returns only the signed-in student's payments and
 * receipts (ownership is checked server-side); no student id is ever sent.
 */
export const paymentHistoryService = {
  async fetchHistory(
    query: { page: number; limit: number },
    signal?: AbortSignal,
  ): Promise<PaymentHistoryPage> {
    const payload = await http.get<unknown>(PAYMENT_ENDPOINTS.history, { params: query, signal });
    return parsePaymentHistory(payload, query);
  },

  /** The PDF receipt. Anything that is not a PDF is refused rather than saved. */
  async downloadReceipt(item: {
    paymentId: string;
    receiptNumber: string | null;
  }): Promise<ReceiptFile> {
    const blob = await http.get<Blob>(PAYMENT_ENDPOINTS.receipt(item.paymentId), {
      responseType: 'blob',
      headers: { Accept: 'application/pdf' },
    });
    if (!(blob instanceof Blob) || (blob.type !== '' && !blob.type.includes('pdf'))) {
      throw new ApiError('unknown', { cause: 'Receipt response was not a PDF' });
    }
    const pdf = blob.type === '' ? new Blob([blob], { type: 'application/pdf' }) : blob;
    return { blob: pdf, fileName: receiptFileName(item) };
  },

  /** Asks the backend to email the existing receipt again (no new invoice is generated). */
  async resendReceipt(paymentId: string, email: string): Promise<void> {
    await http.post<unknown>(PAYMENT_ENDPOINTS.resendReceipt(paymentId), { email });
  },
};
