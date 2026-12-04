/**
 * Organization Admin financial reports. CONFIRMED: implemented by the oes-backend
 * `financial-reports` module (`/api/v1/organization-admin/financial-reports/*`; contract in
 * oes-backend/docs/financial-reports-api.md). Paths are relative to VITE_API_BASE_URL.
 *
 * The organization comes from the session: never send one. Previews are audited; exports are
 * generated in the background and downloaded through the API only.
 */
const BASE = '/organization-admin/financial-reports';

export const FINANCIAL_REPORT_ENDPOINTS = {
  options: `${BASE}/options`,
  transactions: `${BASE}/transactions`,
  schoolSummary: `${BASE}/school-summary`,
  exports: `${BASE}/exports`,
  export: (id: string) => `${BASE}/exports/${encodeURIComponent(id)}`,
  exportRetry: (id: string) => `${BASE}/exports/${encodeURIComponent(id)}/retry`,
  exportDownload: (id: string) => `${BASE}/exports/${encodeURIComponent(id)}/download`,
} as const;
