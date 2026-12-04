import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';

import {
  paymentHistoryQueryKey,
  paymentHistoryService,
} from '@/services/payments/payment-history-service';

/**
 * The student's payments, latest first. Refetched on window focus so a payment confirmed by the
 * backend in the meantime (e.g. by a webhook) shows its final status and receipt.
 */
export function usePaymentHistory(page: number, limit: number) {
  return useQuery({
    queryKey: paymentHistoryQueryKey(page, limit),
    queryFn: ({ signal }) => paymentHistoryService.fetchHistory({ page, limit }, signal),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
    retry: (failureCount, error) => !error.isClientError && failureCount < 2,
    meta: { suppressErrorNotification: true },
  });
}

export function useResendReceipt() {
  return useMutation({
    mutationFn: (request: { paymentId: string; email: string }) =>
      paymentHistoryService.resendReceipt(request.paymentId, request.email),
    retry: false,
    meta: { suppressErrorNotification: true },
  });
}
