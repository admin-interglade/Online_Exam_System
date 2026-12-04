import { unavailable, type UnavailableReason } from '../organization-revenue/index.js';

/**
 * Financial report rules (ADR 0018). Pure: report types, formats, limits, retention, the column
 * layout of each report (with what the platform cannot provide), file names and statuses.
 * Items marked "to confirm" in docs/financial-reports-api.md await finance sign-off.
 */

export const REPORT_TYPES = ['TRANSACTIONS', 'SCHOOL_PAYMENT_SUMMARY'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const EXPORT_FORMATS = ['XLSX', 'CSV', 'PDF'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_STATUSES = ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED'] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

export const REPORT_TITLES: Readonly<Record<ReportType, string>> = {
  TRANSACTIONS: 'Registration-fee transactions',
  SCHOOL_PAYMENT_SUMMARY: 'School-wise payment summary',
};

const SLUGS: Readonly<Record<ReportType, string>> = {
  TRANSACTIONS: 'transactions',
  SCHOOL_PAYMENT_SUMMARY: 'school-payment-summary',
};

export const CONTENT_TYPES: Readonly<Record<ExportFormat, string>> = {
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  CSV: 'text/csv; charset=utf-8',
  PDF: 'application/pdf',
};

/** Rows one export may hold; more fails with TOO_MANY_ROWS (narrow the filters). To confirm. */
export const EXPORT_MAX_ROWS: Readonly<Record<ExportFormat, number>> = {
  XLSX: 50_000,
  CSV: 100_000,
  PDF: 2_000,
};

/** How long a finished file can be downloaded before it is deleted. To confirm. */
export const EXPORT_RETENTION_DAYS = 7;

/** A PROCESSING job untouched this long is assumed lost (crashed worker) and picked up again. */
export const EXPORT_LOCK_TIMEOUT_MINUTES = 10;

/** Tries per job (claims) before an unexpected error marks it FAILED. */
export const EXPORT_MAX_ATTEMPTS = 3;

/** Exports listed in the history. */
export const EXPORT_LIST_LIMIT = 50;

/** Rows read per batch while building a transactions export. */
export const EXPORT_BATCH_SIZE = 1_000;

/** Why an invoice figure is missing: the platform has no invoices. */
export const NO_INVOICE_DATA = {
  available: false as const,
  reason: 'NO_INVOICE_DATA' as const,
  message:
    'The platform does not issue invoices, so invoice numbers, dates, amounts, outstanding balances and statuses cannot be reported.',
};

export const NOT_RECORDED_REASONS = {
  NO_SETTLEMENT_DATA: unavailable('NO_SETTLEMENT_DATA'),
  NO_TAX_DATA: unavailable('NO_TAX_DATA'),
  NO_DISCOUNT_DATA: unavailable('NO_DISCOUNT_DATA'),
  NO_INVOICE_DATA,
} as const;
export type NotRecordedReason = keyof typeof NOT_RECORDED_REASONS;

export type ColumnKind = 'text' | 'money' | 'count' | 'datetime';

export interface ColumnSpec {
  readonly key: string;
  readonly header: string;
  readonly kind: ColumnKind;
  /** Relative width (XLSX characters; scaled to the page in PDF). */
  readonly width: number;
  /** A column the accounting story asks for that the platform does not record: always blank. */
  readonly notRecorded?: NotRecordedReason;
}

export const TRANSACTION_COLUMNS: readonly ColumnSpec[] = [
  { key: 'paymentId', header: 'Transaction ID', kind: 'text', width: 38 },
  { key: 'gatewayTransactionId', header: 'Gateway transaction ID', kind: 'text', width: 26 },
  { key: 'studentId', header: 'Student ID', kind: 'text', width: 38 },
  { key: 'studentName', header: 'Student name', kind: 'text', width: 24 },
  { key: 'schoolCode', header: 'School code', kind: 'text', width: 12 },
  { key: 'schoolName', header: 'School', kind: 'text', width: 26 },
  { key: 'categoryName', header: 'Category', kind: 'text', width: 16 },
  { key: 'purpose', header: 'Fee type', kind: 'text', width: 16 },
  { key: 'paymentMode', header: 'Payment mode', kind: 'text', width: 12 },
  { key: 'method', header: 'Payment method', kind: 'text', width: 12 },
  { key: 'currency', header: 'Currency', kind: 'text', width: 9 },
  { key: 'amount', header: 'Transaction amount', kind: 'money', width: 14 },
  { key: 'tax', header: 'Tax amount', kind: 'money', width: 11, notRecorded: 'NO_TAX_DATA' },
  { key: 'paidAmount', header: 'Paid amount', kind: 'money', width: 13 },
  { key: 'refundedAmount', header: 'Refund amount', kind: 'money', width: 13 },
  { key: 'netAmount', header: 'Net amount', kind: 'money', width: 13 },
  { key: 'status', header: 'Payment status', kind: 'text', width: 18 },
  { key: 'transactionDate', header: 'Transaction date', kind: 'datetime', width: 17 },
  { key: 'paidAt', header: 'Paid at', kind: 'datetime', width: 17 },
  { key: 'lastRefundAt', header: 'Refund date', kind: 'datetime', width: 17 },
  {
    key: 'invoiceReference',
    header: 'Invoice reference',
    kind: 'text',
    width: 14,
    notRecorded: 'NO_INVOICE_DATA',
  },
  {
    key: 'settlementReference',
    header: 'Settlement reference',
    kind: 'text',
    width: 14,
    notRecorded: 'NO_SETTLEMENT_DATA',
  },
];

export const SCHOOL_SUMMARY_COLUMNS: readonly ColumnSpec[] = [
  { key: 'schoolCode', header: 'School ID', kind: 'text', width: 12 },
  { key: 'schoolName', header: 'School name', kind: 'text', width: 28 },
  { key: 'currency', header: 'Currency', kind: 'text', width: 9 },
  { key: 'paymentCount', header: 'Payments', kind: 'count', width: 10 },
  { key: 'totalAmount', header: 'Amount of all payments', kind: 'money', width: 16 },
  { key: 'collectedCount', header: 'Paid payments', kind: 'count', width: 12 },
  { key: 'gross', header: 'Amount paid (gross)', kind: 'money', width: 16 },
  { key: 'refunds', header: 'Refunds', kind: 'money', width: 13 },
  { key: 'net', header: 'Net revenue', kind: 'money', width: 14 },
  { key: 'pendingCount', header: 'Pending payments', kind: 'count', width: 14 },
  { key: 'pendingAmount', header: 'Pending amount', kind: 'money', width: 14 },
  { key: 'failedCount', header: 'Failed payments', kind: 'count', width: 14 },
  { key: 'failedAmount', header: 'Failed amount', kind: 'money', width: 14 },
  {
    key: 'invoiceNumber',
    header: 'Invoice number',
    kind: 'text',
    width: 13,
    notRecorded: 'NO_INVOICE_DATA',
  },
  {
    key: 'invoiceAmount',
    header: 'Invoice amount',
    kind: 'money',
    width: 13,
    notRecorded: 'NO_INVOICE_DATA',
  },
  { key: 'tax', header: 'Tax amount', kind: 'money', width: 11, notRecorded: 'NO_TAX_DATA' },
  {
    key: 'outstandingAmount',
    header: 'Outstanding amount',
    kind: 'money',
    width: 14,
    notRecorded: 'NO_INVOICE_DATA',
  },
  {
    key: 'invoiceStatus',
    header: 'Invoice status',
    kind: 'text',
    width: 13,
    notRecorded: 'NO_INVOICE_DATA',
  },
];

export const COLUMNS: Readonly<Record<ReportType, readonly ColumnSpec[]>> = {
  TRANSACTIONS: TRANSACTION_COLUMNS,
  SCHOOL_PAYMENT_SUMMARY: SCHOOL_SUMMARY_COLUMNS,
};

/** The column list as the API describes it: which are recorded, and why the others are not. */
export function columnAvailability(type: ReportType) {
  return COLUMNS[type].map((column) =>
    column.notRecorded
      ? {
          key: column.key,
          header: column.header,
          kind: column.kind,
          ...NOT_RECORDED_REASONS[column.notRecorded],
        }
      : { key: column.key, header: column.header, kind: column.kind, available: true as const },
  );
}

export const STATUS_LABELS: Readonly<Record<string, string>> = {
  CREATED: 'Created',
  PENDING: 'Pending',
  SUCCEEDED: 'Successful',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  PARTIALLY_REFUNDED: 'Partially refunded',
  REFUNDED: 'Refunded',
};

export const PURPOSE_LABELS: Readonly<Record<string, string>> = {
  REGISTRATION_FEE: 'Registration fee',
  EXAM_FEE: 'Exam fee',
  ALL: 'Registration and exam fees',
};

/**
 * Download name, e.g. `financial-transactions-2026-11-05_2026-12-04-FR-1001.xlsx`. Built from
 * validated values only (no user-typed text).
 */
export function exportFileName(
  type: ReportType,
  format: ExportFormat,
  period: { from: string; to: string },
  reference: string,
): string {
  return `financial-${SLUGS[type]}-${period.from}_${period.to}-${reference}.${format.toLowerCase()}`;
}

/** What the client may do with an export: a COMPLETED one past its expiry counts as EXPIRED. */
export function effectiveExportStatus(
  status: ExportStatus,
  expiresAt: Date | null,
  now: Date,
): ExportStatus {
  if (status === 'COMPLETED' && expiresAt !== null && expiresAt <= now) return 'EXPIRED';
  return status;
}

/** "2026-12-04 14:05" in the organization's time zone; the same text in every format. */
export function formatDateTime(value: Date | null, timeZone: string): string | null {
  if (!value) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(value)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year ?? ''}-${parts.month ?? ''}-${parts.day ?? ''} ${parts.hour ?? ''}:${parts.minute ?? ''}`;
}

export const UNAVAILABLE_FILTERS = {
  examCycle: unavailable('NO_EXAM_CYCLES'),
  paymentModeOffline: unavailable('NO_OFFLINE_PAYMENTS'),
} as const;

export const SCHEDULING_UNAVAILABLE = {
  available: false as const,
  reason: 'SCHEDULING_NOT_ENABLED' as const,
  message:
    'Scheduled monthly reports are optional and not enabled. Generate reports on demand instead.',
};

export type { UnavailableReason };
