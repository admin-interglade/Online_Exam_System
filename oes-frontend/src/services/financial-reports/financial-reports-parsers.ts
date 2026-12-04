import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import { amount, unavailable } from '@/services/organization-revenue/organization-revenue-parsers';
import { type ReportingPeriod } from '@/types/admin-dashboard';
import {
  COLUMN_KINDS,
  EXPORT_FORMATS,
  EXPORT_STATUSES,
  type FinancialReportExport,
  type FinancialReportOptions,
  REPORT_TYPES,
  type ReportColumn,
  type SchoolSummaryPreview,
  type SchoolSummaryRow,
  type SummaryFigures,
  type TransactionPreview,
  type TransactionRow,
} from '@/types/financial-reports';
import { PAYMENT_STATUSES, PURPOSES } from '@/types/organization-revenue';

/*
 * Narrowing parsers for financial reports. A malformed amount fails the whole response (the
 * section shows its error state); it never becomes a silent zero.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function day(value: unknown): string {
  const result = text(value);
  if (!DAY.test(result)) throw new ShapeError();
  return result;
}

function period(value: unknown): ReportingPeriod {
  const raw = record(value);
  return { from: day(raw.from), to: day(raw.to) };
}

function column(value: unknown): ReportColumn {
  const raw = record(value);
  const base = {
    key: text(raw.key),
    header: text(raw.header),
    kind: oneOf(raw.kind, COLUMN_KINDS),
  };
  return raw.available === true ? { ...base, available: true } : { ...base, ...unavailable(raw) };
}

function school(value: unknown) {
  const raw = record(value);
  return {
    id: text(raw.id),
    code: text(raw.code),
    name: text(raw.name),
    isActive: bool(raw.isActive),
  };
}

function schoolRef(raw: Record<string, unknown>) {
  return { id: text(raw.id), code: text(raw.code), name: text(raw.name) };
}

function context(raw: Record<string, unknown>) {
  return {
    currency: text(raw.currency),
    period: period(raw.period),
    purpose: oneOf(raw.purpose, PURPOSES),
    timeZone: text(raw.timeZone),
    columns: list(raw.columns).map(column),
  };
}

export const parseFinancialReportOptions = (payload: unknown): FinancialReportOptions =>
  parseEnvelope(payload, 'financial report options', (data) => {
    const raw = record(data);
    const filters = record(raw.filters);
    return {
      timeZone: text(raw.timeZone),
      today: day(raw.today),
      defaultPeriod: period(raw.defaultPeriod),
      maxRangeDays: count(raw.maxRangeDays),
      defaultCurrency: text(raw.defaultCurrency),
      currencies: list(raw.currencies).map(text),
      purposes: list(raw.purposes).map((item) => oneOf(item, PURPOSES)),
      defaultPurpose: oneOf(raw.defaultPurpose, PURPOSES),
      statuses: list(raw.statuses).map((item) => oneOf(item, PAYMENT_STATUSES)),
      methods: list(raw.methods).map(text),
      schools: list(raw.schools).map(school),
      categories: list(raw.categories).map((item) => {
        const category = record(item);
        return {
          id: text(category.id),
          name: text(category.name),
          isActive: bool(category.isActive),
        };
      }),
      reportTypes: list(raw.reportTypes).map((item) => {
        const type = record(item);
        return {
          type: oneOf(type.type, REPORT_TYPES),
          title: text(type.title),
          description: text(type.description),
          columns: list(type.columns).map(column),
          sortFields: list(type.sortFields).map(text),
          defaultSort: text(type.defaultSort),
        };
      }),
      formats: list(raw.formats).map((item) => {
        const format = record(item);
        return {
          format: oneOf(format.format, EXPORT_FORMATS),
          maxRows: count(format.maxRows),
          extension: text(format.extension),
        };
      }),
      retentionDays: count(raw.retentionDays),
      filters: {
        examCycle: unavailable(filters.examCycle),
        paymentModeOffline: unavailable(filters.paymentModeOffline),
      },
      scheduling: unavailable(raw.scheduling),
    };
  });

function transactionRow(value: unknown): TransactionRow {
  const raw = record(value);
  const student = record(raw.student);
  const category = raw.category === null ? null : record(raw.category);
  const purpose = oneOf(raw.purpose, PURPOSES);
  if (purpose === 'ALL' || raw.paymentMode !== 'ONLINE') throw new ShapeError();
  return {
    paymentId: text(raw.paymentId),
    gatewayTransactionId: nullableText(raw.gatewayTransactionId),
    student: { id: text(student.id), name: text(student.name) },
    school: raw.school === null ? null : schoolRef(record(raw.school)),
    category: category ? { id: text(category.id), name: text(category.name) } : null,
    purpose,
    paymentMode: 'ONLINE',
    method: text(raw.method),
    currency: text(raw.currency),
    amount: amount(raw.amount),
    paidAmount: amount(raw.paidAmount),
    refundedAmount: amount(raw.refundedAmount),
    netAmount: amount(raw.netAmount),
    status: oneOf(raw.status, PAYMENT_STATUSES),
    transactionDate: text(raw.transactionDate),
    paidAt: nullableText(raw.paidAt),
    lastRefundAt: nullableText(raw.lastRefundAt),
  };
}

export const parseTransactionPreview = (payload: unknown): TransactionPreview =>
  parseEnvelope(payload, 'transaction report', (data) => {
    const raw = record(data);
    const totals = record(raw.totals);
    return {
      ...context(raw),
      items: list(raw.items).map(transactionRow),
      page: pageMeta(raw.page),
      totals: {
        count: count(totals.count),
        amount: amount(totals.amount),
        paidAmount: amount(totals.paidAmount),
        refundedAmount: amount(totals.refundedAmount),
        netAmount: amount(totals.netAmount),
      },
    };
  });

function figures(raw: Record<string, unknown>): SummaryFigures {
  return {
    paymentCount: count(raw.paymentCount),
    totalAmount: amount(raw.totalAmount),
    collectedCount: count(raw.collectedCount),
    gross: amount(raw.gross),
    refunds: amount(raw.refunds),
    net: amount(raw.net),
    pendingCount: count(raw.pendingCount),
    pendingAmount: amount(raw.pendingAmount),
    failedCount: count(raw.failedCount),
    failedAmount: amount(raw.failedAmount),
  };
}

function summaryRow(value: unknown): SchoolSummaryRow {
  const raw = record(value);
  return { school: raw.school === null ? null : school(raw.school), ...figures(raw) };
}

export const parseSchoolSummaryPreview = (payload: unknown): SchoolSummaryPreview =>
  parseEnvelope(payload, 'school payment summary', (data) => {
    const raw = record(data);
    return {
      ...context(raw),
      invoices: unavailable(raw.invoices),
      items: list(raw.items).map(summaryRow),
      totals: figures(record(raw.totals)),
    };
  });

function nullableCount(value: unknown): number | null {
  return value === null ? null : count(value);
}

function exportJob(value: unknown): FinancialReportExport {
  const raw = record(value);
  const requestedBy = record(raw.requestedBy);
  const error = raw.error === null ? null : record(raw.error);
  return {
    id: text(raw.id),
    reference: text(raw.reference),
    reportType: oneOf(raw.reportType, REPORT_TYPES),
    format: oneOf(raw.format, EXPORT_FORMATS),
    status: oneOf(raw.status, EXPORT_STATUSES),
    progress: count(raw.progress),
    period: period(raw.period),
    requestedBy: { id: nullableText(requestedBy.id), name: nullableText(requestedBy.name) },
    requestedAt: text(raw.requestedAt),
    completedAt: nullableText(raw.completedAt),
    expiresAt: nullableText(raw.expiresAt),
    rowCount: nullableCount(raw.rowCount),
    fileName: nullableText(raw.fileName),
    sizeBytes: nullableCount(raw.sizeBytes),
    retryCount: count(raw.retryCount),
    error: error ? { code: text(error.code), message: text(error.message) } : null,
    downloadAvailable: bool(raw.downloadAvailable),
    canRetry: bool(raw.canRetry),
  };
}

export const parseFinancialExport = (payload: unknown): FinancialReportExport =>
  parseEnvelope(payload, 'financial report export', exportJob);

export const parseFinancialExports = (payload: unknown): FinancialReportExport[] =>
  parseEnvelope(payload, 'financial report exports', (data) => list(data).map(exportJob));
