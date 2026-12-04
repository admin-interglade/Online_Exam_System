import { keepPreviousData, useQuery } from '@tanstack/react-query';

import {
  organizationRevenueService,
  REVENUE_QUERY_KEYS,
  type RevenueParams,
} from '@/services/organization-revenue/organization-revenue-service';

/**
 * Revenue dashboard queries. One query per widget, so each loads, fails and retries on its own;
 * widgets render their own error UI, so the global error toast is suppressed. Parameters are part
 * of the key: a filter change starts a new request and React Query aborts the stale one.
 */
const WIDGET_META = { suppressErrorNotification: true } as const;
const STALE_TIME_MS = 60 * 1000;

export function useRevenueOptions() {
  return useQuery({
    queryKey: REVENUE_QUERY_KEYS.options(),
    queryFn: ({ signal }) => organizationRevenueService.fetchOptions(signal),
    staleTime: STALE_TIME_MS,
    meta: WIDGET_META,
  });
}

type Fetcher<T> = (params: RevenueParams, signal?: AbortSignal) => Promise<T>;

function useWidget<T>(widget: string, fetcher: Fetcher<T>, params: RevenueParams) {
  return useQuery({
    queryKey: REVENUE_QUERY_KEYS.widget(widget, params),
    queryFn: ({ signal }) => fetcher(params, signal),
    staleTime: STALE_TIME_MS,
    placeholderData: keepPreviousData,
    meta: WIDGET_META,
  });
}

const s = organizationRevenueService;
export const useRevenueSummary = (params: RevenueParams) =>
  useWidget('summary', s.fetchSummary, params);
export const useRevenueTrends = (params: RevenueParams) =>
  useWidget('trends', s.fetchTrends, params);
export const useRevenueBySchool = (params: RevenueParams) =>
  useWidget('by-school', s.fetchBySchool, params);
export const useRevenueByCategory = (params: RevenueParams) =>
  useWidget('by-category', s.fetchByCategory, params);
export const useRevenueByPaymentMode = (params: RevenueParams) =>
  useWidget('by-payment-mode', s.fetchByPaymentMode, params);
export const useRevenuePaymentStatus = (params: RevenueParams) =>
  useWidget('payment-status', s.fetchPaymentStatus, params);
export const useRevenueDiscounts = (params: RevenueParams) =>
  useWidget('discounts', s.fetchDiscounts, params);
export const useRevenueTransactions = (params: RevenueParams) =>
  useWidget('transactions', s.fetchTransactions, params);
export const useRevenueReconciliation = (params: RevenueParams) =>
  useWidget('reconciliation', s.fetchReconciliation, params);
