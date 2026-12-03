/**
 * Configuration service. CONFIRMED: implemented by the oes-backend `system-settings` module
 * (ADR 0011). Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 */
export const CONFIGURATION_ENDPOINTS = {
  /** GET: every managed setting with value, default, type, range, unit, last change. PUT: change. */
  settings: '/admin/settings',
  /** POST { settings, acknowledgeSensitive }: checks without saving. */
  validate: '/admin/settings/validate',
  /** GET ?key&administratorId&from&to&outcome&page&pageSize. */
  history: '/admin/settings/history',
  /** GET (public): `{ enabled, message }` for the maintenance banner. */
  maintenanceBanner: '/maintenance/banner',
} as const;
