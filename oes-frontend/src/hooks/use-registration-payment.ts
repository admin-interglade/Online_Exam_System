import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
  paymentService,
  REGISTRATION_PAYMENT_QUERY_KEY,
} from '@/services/payments/payment-service';
import { STUDENT_DASHBOARD_QUERY_KEY } from '@/services/student-dashboard/student-dashboard-service';

/**
 * The backend's registration-fee status. Refetched on window focus, so returning from a hosted
 * checkout or another tab shows the confirmed state, never the redirect's claim.
 */
export function useRegistrationPayment() {
  return useQuery({
    queryKey: REGISTRATION_PAYMENT_QUERY_KEY,
    queryFn: ({ signal }) => paymentService.fetchRegistrationPayment(signal),
    enabled: paymentService.isConfigured(),
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: (failureCount, error) => !error.isClientError && failureCount < 2,
    meta: { suppressErrorNotification: true },
  });
}

/** Re-reads the payment status (and the dashboard, which shows it too) from the backend. */
export function useRefreshPaymentStatus() {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: REGISTRATION_PAYMENT_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: STUDENT_DASHBOARD_QUERY_KEY });
  }, [queryClient]);
}
