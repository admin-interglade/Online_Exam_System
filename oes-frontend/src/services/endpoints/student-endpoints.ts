/**
 * Student endpoints. Paths are relative to VITE_API_BASE_URL (`…/api/v1`). The student is
 * identified by the session cookie only: no student id is ever sent.
 *
 * CONFIRMED: implemented by the oes-backend `student-dashboard`, `student-profile` and
 * `student-notifications` modules (oes-backend docs/student-portal-api.md).
 */
export const STUDENT_ENDPOINTS = {
  /** R18 GET: the consolidated dashboard. */
  dashboard: '/student/dashboard',
  /** R8 GET: the profile. R9 PUT: update editable fields (contact, address, photo). */
  profile: '/student/profile',
  /** GET ?page&limit&category&unreadOnly: the student's notifications. */
  notifications: '/student/notifications',
  /** GET: unread count for the bell. */
  notificationsUnreadCount: '/student/notifications/unread-count',
  /** PUT: mark every notification read. */
  notificationsReadAll: '/student/notifications/read-all',
  /** PUT: mark one notification read (idempotent). */
  notificationRead: (id: string) => `/student/notifications/${encodeURIComponent(id)}/read`,
} as const;
