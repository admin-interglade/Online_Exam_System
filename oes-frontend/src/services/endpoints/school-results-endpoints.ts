/**
 * School Results and Reports. CONFIRMED: implemented by the oes-backend `school-results` module
 * (`/api/v1/school-admin/results/*`, permissions `results:read` + `reports:read` and a
 * school-scoped session; contract in oes-backend/docs/school-results-api.md). Paths are relative
 * to VITE_API_BASE_URL (`…/api/v1`).
 *
 * The school is taken from the session. NEVER send a school id: the backend rejects it (400).
 */
export const SCHOOL_RESULTS_ENDPOINTS = {
  /** GET: the school, exams with results, levels, grades, statuses, export limits. */
  options: '/school-admin/results/options',
  /** GET ?examId&examLevelId&grade&from&to&resultStatus&qualificationStatus&page&pageSize&sort */
  results: '/school-admin/results',
  /** GET ?examId&examLevelId&grade&from&to&qualificationStatus&page&pageSize */
  qualified: '/school-admin/results/qualified-students',
  /** GET ?examId (required)&grade: school vs organization section averages (aggregates). */
  sectionPerformance: '/school-admin/results/section-performance',
  /** GET: recent exports; POST { reportType, format, filters, sort? }: start one (202). */
  exports: '/school-admin/results/exports',
  /** GET: one export and its status. */
  exportById: (id: string) => `/school-admin/results/exports/${encodeURIComponent(id)}`,
  /** GET: the finished file (attachment). */
  exportDownload: (id: string) =>
    `/school-admin/results/exports/${encodeURIComponent(id)}/download`,
} as const;
