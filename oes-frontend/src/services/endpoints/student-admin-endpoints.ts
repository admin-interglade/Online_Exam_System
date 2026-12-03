/**
 * Central student management. CONFIRMED: implemented by the oes-backend `student-management`
 * module (ADR 0010). These replace the epic's references R59/R60/R62 (`/api/admin/students…`)
 * under the versioned base path; R61 (create student) is not built. Paths are relative to
 * VITE_API_BASE_URL (`…/api/v1`).
 */
const student = (id: string) => `/admin/students/${encodeURIComponent(id)}`;

export const STUDENT_ADMIN_ENDPOINTS = {
  /** GET ?page&pageSize&name&email&mobile&schoolId&category&grade&status&sort. */
  list: '/admin/students',
  /** GET: categories, grades and statuses for filters and forms. */
  options: '/admin/students/options',
  /** GET one student; PATCH { dateOfBirth?, grade?, schoolId?, reason }. */
  detail: student,
  /** POST { reason }. */
  deactivate: (id: string) => `${student(id)}/deactivate`,
  /** POST { reason }: restores the status before deactivation. */
  reactivate: (id: string) => `${student(id)}/reactivate`,
  payments: (id: string) => `${student(id)}/payments`,
  attempts: (id: string) => `${student(id)}/attempts`,
  results: (id: string) => `${student(id)}/results`,
  proctoring: (id: string) => `${student(id)}/proctoring`,
  /** GET: profile changes (old/new values) and the audit trail. */
  history: (id: string) => `${student(id)}/history`,
  /** GET ?sourceId&targetId: both accounts, rows to move, blocking conflicts. */
  mergePreview: '/admin/students/merge-preview',
  /** POST { sourceStudentId, targetStudentId, reason, identityVerification, confirm: true }. */
  merge: '/admin/students/merge',
  /** GET ?status&page&pageSize (default PENDING). */
  changeRequests: '/admin/students/change-requests',
  /** POST { decision: APPROVED | REJECTED, reason }. */
  decision: (requestId: string) =>
    `/admin/students/change-requests/${encodeURIComponent(requestId)}/decision`,
} as const;
