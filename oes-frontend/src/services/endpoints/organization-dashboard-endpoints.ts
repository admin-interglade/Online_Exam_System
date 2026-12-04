/**
 * Organization Admin dashboard. CONFIRMED: implemented by the oes-backend
 * `organization-dashboard` module (`/api/v1/organization-admin/*`, role ORGANIZATION_ADMIN and
 * permission `organization-admin-dashboard:view`; contract in
 * oes-backend/docs/organization-dashboard-api.md). Paths are relative to VITE_API_BASE_URL.
 *
 * The organization is taken from the session; never send one. A school id is a filter checked
 * against that organization (400 otherwise). There is no exam-cycle filter yet.
 */
export const ORGANIZATION_DASHBOARD_ENDPOINTS = {
  /** GET: organization, time zone, default period, widget availability, filter options. */
  overview: '/organization-admin/dashboard/overview',
  /** GET ?schoolId&categoryId: schools and students by status, per school. */
  summary: '/organization-admin/dashboard/summary',
  /** GET ?from&to&schoolId&categoryId&examLevelId&examId: funnel and trend. */
  registrations: '/organization-admin/dashboard/registrations',
  /** GET ?from&to&schoolId&categoryId&examLevelId&examId: participation and pass rates. */
  examPerformance: '/organization-admin/dashboard/exam-performance',
  /** GET ?from&to&categoryId&examLevelId&examId&metric&limit: ranked schools. */
  topSchools: '/organization-admin/dashboard/top-schools',
  /** GET ?from&to&schoolId&categoryId&examLevelId&examId: incidents and reviews. */
  proctoring: '/organization-admin/dashboard/proctoring',
  /** GET ?from&to&categoryId&examLevelId&examId: one school's figures (404 outside the org). */
  school: (schoolId: string) =>
    `/organization-admin/schools/${encodeURIComponent(schoolId)}/dashboard`,
} as const;
