/**
 * Organization Admin revenue dashboard. CONFIRMED: implemented by the oes-backend
 * `organization-revenue` module (`/api/v1/organization-admin/revenue/*`; contract in
 * oes-backend/docs/organization-revenue-api.md). Paths are relative to VITE_API_BASE_URL.
 *
 * The organization comes from the session: never send one. Taxes, discounts, offline and
 * school-sponsored payments and gateway reconciliation have no data source yet; their endpoints
 * answer with `available: false`.
 */
export const ORGANIZATION_REVENUE_ENDPOINTS = {
  options: '/organization-admin/revenue/options',
  summary: '/organization-admin/revenue/summary',
  trends: '/organization-admin/revenue/trends',
  bySchool: '/organization-admin/revenue/by-school',
  byCategory: '/organization-admin/revenue/by-category',
  byPaymentMode: '/organization-admin/revenue/by-payment-mode',
  paymentStatus: '/organization-admin/revenue/payment-status',
  discounts: '/organization-admin/revenue/discounts',
  /** Paginated; every call is audited by the backend. */
  transactions: '/organization-admin/revenue/transactions',
  reconciliation: '/organization-admin/revenue/reconciliation',
} as const;
