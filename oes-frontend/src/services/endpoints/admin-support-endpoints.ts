/**
 * Admin support lookup (oes-backend docs/admin-support-api.md). Paths are relative to
 * VITE_API_BASE_URL (`…/api/v1`).
 */
const support = '/admin/support';
const enc = encodeURIComponent;

export const ADMIN_SUPPORT_ENDPOINTS = {
  studentAttempts: (studentId: string) => `${support}/students/${enc(studentId)}/attempts`,
  attemptTimeline: (attemptId: string) => `${support}/attempts/${enc(attemptId)}/timeline`,
} as const;
