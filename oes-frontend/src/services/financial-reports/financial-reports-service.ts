import { http } from '@/services/api/api-client';
import { FINANCIAL_REPORT_ENDPOINTS } from '@/services/endpoints';
import {
  type CreateFinancialExportRequest,
  type ExportFormat,
  type FinancialReportExport,
  type FinancialReportOptions,
  type ReportFilters,
  type ReportType,
  type SchoolSummaryPreview,
  type TransactionPreview,
} from '@/types/financial-reports';

import {
  parseFinancialExport,
  parseFinancialExports,
  parseFinancialReportOptions,
  parseSchoolSummaryPreview,
  parseTransactionPreview,
} from './financial-reports-parsers';

/** Query parameters of one request. Never contains an organization id. */
export type ReportParams = Readonly<Record<string, string | number>>;

/**
 * The filters a report sends: only those that are set, in a fixed order (stable cache keys).
 * The payment status filter exists only for the transaction report.
 */
export function reportFilterParams(
  type: ReportType,
  filters: ReportFilters,
): Record<string, string> {
  const params: Record<string, string> = {};
  if (filters.range) {
    params.from = filters.range.from;
    params.to = filters.range.to;
  }
  if (filters.currency) params.currency = filters.currency;
  if (filters.purpose) params.purpose = filters.purpose;
  if (filters.schoolId) params.schoolId = filters.schoolId;
  if (filters.categoryId) params.categoryId = filters.categoryId;
  if (filters.method) params.method = filters.method;
  if (type === 'TRANSACTIONS' && filters.status) params.status = filters.status;
  return params;
}

/** The export request for what is on screen. `requestId` makes a repeated submit idempotent. */
export function exportRequest(
  type: ReportType,
  format: ExportFormat,
  filters: ReportFilters,
  sort: string,
  requestId: string,
): CreateFinancialExportRequest {
  return {
    reportType: type,
    format,
    filters: reportFilterParams(type, filters),
    sort,
    confirmed: true,
    requestId,
  };
}

export const FINANCIAL_REPORT_QUERY_KEYS = {
  all: ['financial-reports'] as const,
  options: () => [...FINANCIAL_REPORT_QUERY_KEYS.all, 'options'] as const,
  transactions: (params: ReportParams) =>
    [...FINANCIAL_REPORT_QUERY_KEYS.all, 'transactions', params] as const,
  schoolSummary: (params: ReportParams) =>
    [...FINANCIAL_REPORT_QUERY_KEYS.all, 'school-summary', params] as const,
  exports: () => [...FINANCIAL_REPORT_QUERY_KEYS.all, 'exports'] as const,
};

const E = FINANCIAL_REPORT_ENDPOINTS;

/** Financial reports API. Every call throws ApiError on failure. */
export const financialReportsService = {
  async fetchOptions(signal?: AbortSignal): Promise<FinancialReportOptions> {
    return parseFinancialReportOptions(await http.get<unknown>(E.options, { signal }));
  },
  async fetchTransactions(params: ReportParams, signal?: AbortSignal): Promise<TransactionPreview> {
    return parseTransactionPreview(await http.get<unknown>(E.transactions, { signal, params }));
  },
  async fetchSchoolSummary(
    params: ReportParams,
    signal?: AbortSignal,
  ): Promise<SchoolSummaryPreview> {
    return parseSchoolSummaryPreview(await http.get<unknown>(E.schoolSummary, { signal, params }));
  },
  async fetchExports(signal?: AbortSignal): Promise<FinancialReportExport[]> {
    return parseFinancialExports(await http.get<unknown>(E.exports, { signal }));
  },
  async createExport(request: CreateFinancialExportRequest): Promise<FinancialReportExport> {
    return parseFinancialExport(await http.post<unknown>(E.exports, request));
  },
  async retryExport(id: string): Promise<FinancialReportExport> {
    return parseFinancialExport(await http.post<unknown>(E.exportRetry(id)));
  },
  async downloadExport(id: string): Promise<Blob> {
    return http.get<Blob>(E.exportDownload(id), { responseType: 'blob' });
  },
};
