/**
 * School Performance Comparison. CONFIRMED: implemented by the oes-backend `school-performance`
 * module (permissions: Organization Admin + `organization-admin-dashboard:view`, `results:read`,
 * `reports:read`; School Admin + `reports:read` for shared reports; contract in
 * oes-backend/docs/school-performance-api.md). Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 *
 * The organization (and, for School Admins, the school) is taken from the session. NEVER send an
 * organization id: the backend rejects unknown parameters (400).
 */
const BASE = '/organization-admin/school-performance';
const SHARED = '/school-admin/shared-performance-reports';
const id = (value: string) => encodeURIComponent(value);

export const SCHOOL_PERFORMANCE_ENDPOINTS = {
  /** GET: schools, categories, levels, exams, metrics with definitions, comparison limits. */
  options: `${BASE}/options`,
  /** GET ?metric&from&to&categoryId&examLevelId&examId&schoolId&page&pageSize */
  rankings: `${BASE}/rankings`,
  /** GET ?schoolIds=a,b (2–10)&from&to&categoryId&examLevelId&examId */
  comparison: `${BASE}/comparison`,
  /** GET ?examId (required)&categoryId&schoolIds: section heatmap of one exam. */
  sectionPerformance: `${BASE}/section-performance`,
  /** GET ?from&to&categoryId&examLevelId&examId: one school's detail. */
  school: (schoolId: string) => `${BASE}/schools/${id(schoolId)}`,
  /** GET: the active School Admins a share would reach. */
  shareRecipients: (schoolId: string) => `${BASE}/schools/${id(schoolId)}/share-recipients`,
  /** GET: recent exports; POST { reportType, format, filters }: start one (202). */
  exports: `${BASE}/exports`,
  exportById: (exportId: string) => `${BASE}/exports/${id(exportId)}`,
  exportDownload: (exportId: string) => `${BASE}/exports/${id(exportId)}/download`,
  /** GET ?schoolId&page&pageSize; POST { schoolId, requestId, filters, message? } */
  shares: `${BASE}/shares`,
  shareById: (shareId: string) => `${BASE}/shares/${id(shareId)}`,
  /** School Admin: GET ?page&pageSize — reports shared with the caller's school. */
  sharedReports: SHARED,
  sharedReportById: (shareId: string) => `${SHARED}/${id(shareId)}`,
} as const;
