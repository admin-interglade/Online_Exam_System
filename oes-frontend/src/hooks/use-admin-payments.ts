import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  ADMIN_PAYMENTS_QUERY_KEY,
  adminPaymentKeys,
  adminPaymentService,
  REVENUE_QUERY_KEY,
} from '@/services/admin-payments/admin-payment-service';
import { type ApiError } from '@/services/api/api-error';
import {
  type AdminPaymentQuery,
  type RefundRequest,
  type RevenueQuery,
} from '@/types/admin-payments';

const retry = (failureCount: number, error: ApiError) => !error.isClientError && failureCount < 2;
const meta = { suppressErrorNotification: true };

export function useAdminPayments(query: AdminPaymentQuery) {
  return useQuery({
    queryKey: adminPaymentKeys.list(query),
    queryFn: ({ signal }) => adminPaymentService.fetchPayments(query, signal),
    placeholderData: keepPreviousData,
    retry,
    meta,
  });
}

/** One payment. Re-read on focus so webhook-driven refund updates show without reloading. */
export function useAdminPayment(paymentId: string) {
  return useQuery({
    queryKey: adminPaymentKeys.detail(paymentId),
    queryFn: ({ signal }) => adminPaymentService.fetchPayment(paymentId, signal),
    refetchOnWindowFocus: true,
    retry,
    meta,
  });
}

/**
 * Initiates a refund. Never retried automatically; afterwards the payment, the list and the
 * revenue report are re-read so the backend's new state is shown.
 */
export function useRequestRefund(paymentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: RefundRequest) => adminPaymentService.requestRefund(paymentId, request),
    retry: false,
    meta,
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: ADMIN_PAYMENTS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: REVENUE_QUERY_KEY });
    },
  });
}

export function useRevenueReport(query: RevenueQuery) {
  return useQuery({
    queryKey: adminPaymentKeys.revenue(query),
    queryFn: ({ signal }) => adminPaymentService.fetchRevenue(query, signal),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    retry,
    meta,
  });
}
