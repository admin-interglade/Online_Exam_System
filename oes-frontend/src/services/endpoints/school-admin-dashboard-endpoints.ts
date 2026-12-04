/**
 * School Admin dashboard. CONFIRMED: implemented by the oes-backend `school-admin-dashboard`
 * module (`/api/v1/school-admin/dashboard/*`, permission `school-admin-dashboard:view`; contract in
 * oes-backend/docs/school-admin-dashboard-api.md). Paths are relative to VITE_API_BASE_URL
 * (`…/api/v1`). One endpoint per widget so each loads and fails on its own.
 *
 * The school is taken from the session. NEVER send a school id: the backend rejects it (400).
 * Bulk uploads have NO endpoint yet: `overview` reports them as unavailable.
 */
export const SCHOOL_ADMIN_DASHBOARD_ENDPOINTS = {
  /** GET: the school, time zone, default period, filter options, widget availability. */
  overview: '/school-admin/dashboard/overview',
  /** GET ?grade&categoryId: students by account status, grade and category. */
  students: '/school-admin/dashboard/students',
  /** GET ?from&to&grade&categoryId: payments by status and paid / pending group. */
  payments: '/school-admin/dashboard/payments',
  /** GET ?categoryId&examLevelId&limit: upcoming and completed exams, expected participants. */
  exams: '/school-admin/dashboard/exams',
  /** GET ?from&to&grade&categoryId&examLevelId&examId: attendance and pass rates. */
  performance: '/school-admin/dashboard/performance',
  /** GET ?from&to&grade&categoryId&examLevelId&examId&limit: best students of the school. */
  topPerformers: '/school-admin/dashboard/top-performers',
  /** GET ?from&to&categoryId&examLevelId&examId: the school's rank (aggregates only). */
  ranking: '/school-admin/dashboard/ranking',
} as const;
