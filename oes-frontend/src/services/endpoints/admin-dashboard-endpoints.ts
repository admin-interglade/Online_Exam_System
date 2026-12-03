/**
 * Portal Admin dashboard. CONFIRMED: implemented by the oes-backend `admin-dashboard` module
 * (`/api/v1/admin/dashboard/*`, permission `portal-admin-dashboard:view`). Paths are relative to
 * VITE_API_BASE_URL (`…/api/v1`). One endpoint per widget so each loads and fails on its own.
 *
 * Bulk uploads and system alerts have NO endpoint yet: `overview` reports them as unavailable.
 */
export const ADMIN_DASHBOARD_ENDPOINTS = {
  /** GET: time zone, today / current week, max range, which widgets are available. */
  overview: '/admin/dashboard/overview',
  /** GET ?schoolLimit: school totals; students by account status, category and school. */
  students: '/admin/dashboard/students',
  /** GET ?from&to (YYYY-MM-DD, both or neither): student and exam registrations. */
  registrations: '/admin/dashboard/registrations',
  /** GET ?from&to: payments created in the range, by status and paid / pending group. */
  payments: '/admin/dashboard/payments',
  /** GET ?limit: live and upcoming exams with registration and attempt counts. */
  exams: '/admin/dashboard/exams',
  /** GET: proctoring flags waiting for review. */
  proctoring: '/admin/dashboard/proctoring',
} as const;
