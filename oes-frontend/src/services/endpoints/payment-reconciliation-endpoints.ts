/**
 * Payment reconciliation (Organization Admin), as listed in the ticket "Payment webhooks and
 * daily reconciliation". Paths are relative to VITE_API_BASE_URL. The webhook endpoint is
 * gateway-to-backend only and is never called from the browser.
 */
export const PAYMENT_RECONCILIATION_ENDPOINTS = {
  /** GET ?page&pageSize: runs, latest first, with their summaries. */
  runs: '/admin/payments/reconciliation',
  /** GET ?page&pageSize: mismatches found by one run. */
  mismatches: (runId: string) =>
    `/admin/payments/reconciliation/${encodeURIComponent(runId)}/mismatches`,
  /** POST: start a manual reconciliation. */
  run: '/admin/payments/reconciliation/run',
} as const;
