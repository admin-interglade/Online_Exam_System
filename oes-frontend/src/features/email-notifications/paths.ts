/** Email notification history paths: administrators, and a student's own email history. */
export const EMAIL_NOTIFICATION_PATHS = {
  list: '/app/email-notifications',
  detailPattern: '/app/email-notifications/:notificationId',
  detail: (id: string) => `/app/email-notifications/${encodeURIComponent(id)}`,
  studentHistory: '/app/student/email-history',
} as const;

/** Location state that carries the history's filters and page to a notification and back. */
export interface ListReturnState {
  listSearch?: string;
}

export function listPathFrom(state: unknown): string {
  const search =
    typeof state === 'object' && state !== null && 'listSearch' in state
      ? (state as ListReturnState).listSearch
      : undefined;
  return typeof search === 'string' && search.startsWith('?')
    ? `${EMAIL_NOTIFICATION_PATHS.list}${search}`
    : EMAIL_NOTIFICATION_PATHS.list;
}
