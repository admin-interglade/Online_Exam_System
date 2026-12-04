/**
 * Organization Admin financial reports (oes-backend `financial-reports` module, ADR 0018).
 * Figures use the same rules as the revenue dashboard (ADR 0016). Amounts are 2-place decimal
 * strings in one currency. Columns the platform does not record (tax, invoices, settlement)
 * arrive with `available: false` and are never shown as zero.
 */
import { type ReportingPeriod } from '@/types/admin-dashboard';
import {
  type NamedRef,
  type PaymentStatus,
  type Purpose,
  type Unavailable,
} from '@/types/organization-revenue';

export const REPORT_TYPES = ['TRANSACTIONS', 'SCHOOL_PAYMENT_SUMMARY'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const EXPORT_FORMATS = ['XLSX', 'CSV', 'PDF'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_STATUSES = ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED'] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

export const COLUMN_KINDS = ['text', 'money', 'count', 'datetime'] as const;
export type ColumnKind = (typeof COLUMN_KINDS)[number];

export type ReportColumn =
  | { key: string; header: string; kind: ColumnKind; available: true }
  | ({ key: string; header: string; kind: ColumnKind } & Unavailable);

export interface ReportTypeInfo {
  type: ReportType;
  title: string;
  description: string;
  columns: ReportColumn[];
  sortFields: string[];
  defaultSort: string;
}

export interface FinancialReportOptions {
  timeZone: string;
  today: string;
  defaultPeriod: ReportingPeriod;
  maxRangeDays: number;
  defaultCurrency: string;
  currencies: string[];
  purposes: Purpose[];
  defaultPurpose: Purpose;
  statuses: PaymentStatus[];
  methods: string[];
  schools: (NamedRef & { code: string })[];
  categories: NamedRef[];
  reportTypes: ReportTypeInfo[];
  formats: { format: ExportFormat; maxRows: number; extension: string }[];
  retentionDays: number;
  filters: { examCycle: Unavailable; paymentModeOffline: Unavailable };
  scheduling: Unavailable;
}

/** Filters of a report, as in the URL. `null` means "not set" (the backend default). */
export interface ReportFilters {
  range: ReportingPeriod | null;
  currency: string | null;
  purpose: Purpose | null;
  schoolId: string | null;
  categoryId: string | null;
  method: string | null;
  /** Transactions only. */
  status: PaymentStatus | null;
}

interface PreviewContext {
  currency: string;
  period: ReportingPeriod;
  purpose: Purpose;
  timeZone: string;
  columns: ReportColumn[];
}

export interface TransactionRow {
  paymentId: string;
  gatewayTransactionId: string | null;
  student: { id: string; name: string };
  school: { id: string; code: string; name: string } | null;
  category: { id: string; name: string } | null;
  purpose: Exclude<Purpose, 'ALL'>;
  paymentMode: 'ONLINE';
  method: string;
  currency: string;
  amount: string;
  paidAmount: string;
  refundedAmount: string;
  netAmount: string;
  status: PaymentStatus;
  transactionDate: string;
  paidAt: string | null;
  lastRefundAt: string | null;
}

export interface TransactionTotals {
  count: number;
  amount: string;
  paidAmount: string;
  refundedAmount: string;
  netAmount: string;
}

export interface TransactionPreview extends PreviewContext {
  items: TransactionRow[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
  totals: TransactionTotals;
}

export interface SummaryFigures {
  paymentCount: number;
  totalAmount: string;
  collectedCount: number;
  gross: string;
  refunds: string;
  net: string;
  pendingCount: number;
  pendingAmount: string;
  failedCount: number;
  failedAmount: string;
}

export interface SchoolSummaryRow extends SummaryFigures {
  /** `null`: students not linked to a school. */
  school: (NamedRef & { code: string }) | null;
}

export interface SchoolSummaryPreview extends PreviewContext {
  invoices: Unavailable;
  items: SchoolSummaryRow[];
  totals: SummaryFigures;
}

export interface FinancialReportExport {
  id: string;
  /** The job id people see, e.g. FR-1001. */
  reference: string;
  reportType: ReportType;
  format: ExportFormat;
  status: ExportStatus;
  progress: number;
  period: ReportingPeriod;
  requestedBy: { id: string | null; name: string | null };
  requestedAt: string;
  completedAt: string | null;
  expiresAt: string | null;
  rowCount: number | null;
  fileName: string | null;
  sizeBytes: number | null;
  retryCount: number;
  error: { code: string; message: string } | null;
  downloadAvailable: boolean;
  canRetry: boolean;
}

export interface CreateFinancialExportRequest {
  reportType: ReportType;
  format: ExportFormat;
  filters: Record<string, string>;
  sort?: string;
  confirmed: true;
  /** Makes a repeated submission (double click, retry after a timeout) return the same job. */
  requestId: string;
}
