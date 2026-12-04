import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { authService } from '@/services/auth/auth-service';
import { PAYMENT_HISTORY_QUERY_KEY } from '@/services/payments/payment-history-service';
import {
  paymentService,
  paymentStatusQueryKey,
  REGISTRATION_FEE_QUERY_KEY,
} from '@/services/payments/payment-service';
import { STUDENT_DASHBOARD_QUERY_KEY } from '@/services/student-dashboard/student-dashboard-service';
import { useAppDispatch } from '@/store/hooks';
import { sessionRefreshed } from '@/store/slices/auth-slice';

/** How often a payment still being confirmed is re-checked while the page is open. */
export const PAYMENT_STATUS_POLL_MS = 10_000;

/**
 * The fee breakdown and payment status from the backend. Refetched on window focus, so coming
 * back from another tab shows the confirmed state. Loading it never creates an order.
 */
export function useRegistrationFee() {
  return useQuery({
    queryKey: REGISTRATION_FEE_QUERY_KEY,
    queryFn: ({ signal }) => paymentService.fetchRegistrationFee(signal),
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: (failureCount, error) => !error.isClientError && failureCount < 2,
    meta: { suppressErrorNotification: true },
  });
}

/**
 * The latest verified status of one payment. While `poll` is on (a payment is being confirmed)
 * it is re-checked every few seconds until the backend reports SUCCESS or FAILED.
 */
export function usePaymentStatus(paymentId: string | null, poll: boolean) {
  return useQuery({
    queryKey: paymentStatusQueryKey(paymentId ?? ''),
    queryFn: ({ signal }) => paymentService.fetchPaymentStatus(paymentId ?? '', signal),
    enabled: paymentId !== null,
    staleTime: 0,
    refetchInterval: (query) =>
      poll && (query.state.data?.paymentStatus ?? 'PENDING') === 'PENDING'
        ? PAYMENT_STATUS_POLL_MS
        : false,
    retry: (failureCount, error) => !error.isClientError && failureCount < 2,
    meta: { suppressErrorNotification: true },
  });
}

/** Re-reads the fee status, every payment status and the dashboard (which shows it too). */
export function useRefreshPaymentStatus() {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: REGISTRATION_FEE_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: STUDENT_DASHBOARD_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: PAYMENT_HISTORY_QUERY_KEY });
  }, [queryClient]);
}

/**
 * After the backend confirms a payment, re-reads the session so permissions it granted on
 * activation (e.g. exam access) apply without signing in again. Failures are ignored: the next
 * session check picks the change up anyway.
 */
export function useRefreshSessionAfterPayment() {
  const dispatch = useAppDispatch();
  return useCallback(async () => {
    try {
      const user = await authService.fetchSession();
      if (user) dispatch(sessionRefreshed(user));
    } catch {
      // Keep the current session; the payment itself is already confirmed.
    }
  }, [dispatch]);
}
