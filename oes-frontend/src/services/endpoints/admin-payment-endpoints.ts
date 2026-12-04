/**
 * Payment management, refunds and revenue (Organization Admin), as listed in the ticket
 * "Failed/abandoned/duplicate payments and refunds". Paths are relative to VITE_API_BASE_URL.
 * Webhooks are gateway-to-backend only and are never called from the browser.
 */
export const ADMIN_PAYMENT_ENDPOINTS = {
  /** GET ?page&limit&paymentStatus&refundStatus&examCycleId&student&from&to. */
  payments: '/admin/payments',
  /** GET: one payment with attempts, status history and refunds. */
  payment: (paymentId: string) => `/admin/payments/${encodeURIComponent(paymentId)}`,
  /** POST { amount, reason, idempotencyKey }: initiate a refund (202). */
  refunds: (paymentId: string) => `/admin/payments/${encodeURIComponent(paymentId)}/refunds`,
  /** GET ?from&to&examCycleId: collections, refunds and net revenue. */
  revenue: '/admin/reports/revenue',
} as const;
