import { http } from '@/services/api/api-client';
import { ORGANIZATION_REVENUE_ENDPOINTS } from '@/services/endpoints';
import { type RevenueFilters } from '@/types/organization-revenue';

import {
  parseRevenueByCategory,
  parseRevenueByPaymentMode,
  parseRevenueBySchool,
  parseRevenueDiscounts,
  parseRevenueOptions,
  parseRevenuePaymentStatus,
  parseRevenueReconciliation,
  parseRevenueSummary,
  parseRevenueTransactions,
  parseRevenueTrends,
} from './organization-revenue-parsers';

/** Query parameters of one request. Never contains an organization id. */
export type RevenueParams = Readonly<Record<string, string | number>>;

/**
 * The parameters every widget sends for the applied filters: only those that are set, in a fixed
 * order, so unchanged filters keep the same cache key.
 */
export function revenueParams(filters: RevenueFilters, extra: RevenueParams = {}): RevenueParams {
  const params: Record<string, string | number> = {};
  if (filters.range) {
    params.from = filters.range.from;
    params.to = filters.range.to;
  }
  if (filters.currency) params.currency = filters.currency;
  if (filters.purpose) params.purpose = filters.purpose;
  if (filters.schoolId) params.schoolId = filters.schoolId;
  if (filters.categoryId) params.categoryId = filters.categoryId;
  if (filters.method) params.method = filters.method;
  return { ...params, ...extra };
}

export const REVENUE_QUERY_KEYS = {
  all: ['organization-revenue'] as const,
  options: () => [...REVENUE_QUERY_KEYS.all, 'options'] as const,
  widget: (widget: string, params: RevenueParams) =>
    [...REVENUE_QUERY_KEYS.all, widget, params] as const,
};

async function get<T>(
  path: string,
  parse: (payload: unknown) => T,
  params: RevenueParams,
  signal?: AbortSignal,
): Promise<T> {
  return parse(await http.get<unknown>(path, { signal, params }));
}

const E = ORGANIZATION_REVENUE_ENDPOINTS;

/** Revenue dashboard widgets. Each call is independent; every one throws ApiError. */
export const organizationRevenueService = {
  fetchOptions: (signal?: AbortSignal) => get(E.options, parseRevenueOptions, {}, signal),
  fetchSummary: (params: RevenueParams, signal?: AbortSignal) =>
    get(E.summary, parseRevenueSummary, params, signal),
  fetchTrends: (params: RevenueParams, signal?: AbortSignal) =>
    get(E.trends, parseRevenueTrends, params, signal),
  fetchBySchool: (params: RevenueParams, signal?: AbortSignal) =>
    get(E.bySchool, parseRevenueBySchool, params, signal),
  fetchByCategory: (params: RevenueParams, signal?: AbortSignal) =>
    get(E.byCategory, parseRevenueByCategory, params, signal),
  fetchByPaymentMode: (params: RevenueParams, signal?: AbortSignal) =>
    get(E.byPaymentMode, parseRevenueByPaymentMode, params, signal),
  fetchPaymentStatus: (params: RevenueParams, signal?: AbortSignal) =>
    get(E.paymentStatus, parseRevenuePaymentStatus, params, signal),
  fetchDiscounts: (params: RevenueParams, signal?: AbortSignal) =>
    get(E.discounts, parseRevenueDiscounts, params, signal),
  fetchTransactions: (params: RevenueParams, signal?: AbortSignal) =>
    get(E.transactions, parseRevenueTransactions, params, signal),
  fetchReconciliation: (params: RevenueParams, signal?: AbortSignal) =>
    get(E.reconciliation, parseRevenueReconciliation, params, signal),
};
