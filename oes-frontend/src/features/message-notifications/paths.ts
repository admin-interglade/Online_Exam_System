/** SMS / WhatsApp notification dashboard, delivery history and details (administrators). */
export const MESSAGE_NOTIFICATION_PATHS = {
  dashboard: '/app/message-notifications',
  history: '/app/message-notifications/history',
  detailPattern: '/app/message-notifications/history/:notificationId',
  detail: (id: string) => `/app/message-notifications/history/${encodeURIComponent(id)}`,
} as const;

/** Where a fallback email opens: the email notification history's detail page. */
export const fallbackEmailPath = (emailNotificationId: string) =>
  `/app/email-notifications/${encodeURIComponent(emailNotificationId)}`;

/** Location state that carries the page a notification was opened from, with its filters. */
export interface ListReturnState {
  listPath?: string;
}

const RETURN_TARGETS = [MESSAGE_NOTIFICATION_PATHS.history, MESSAGE_NOTIFICATION_PATHS.dashboard];

/** Only this feature's own list pages are accepted as a way back. */
export function listPathFrom(state: unknown): string {
  const path =
    typeof state === 'object' && state !== null && 'listPath' in state
      ? (state as ListReturnState).listPath
      : undefined;
  if (typeof path !== 'string') return MESSAGE_NOTIFICATION_PATHS.history;
  const [pathname] = path.split('?');
  return RETURN_TARGETS.some((target) => target === pathname)
    ? path
    : MESSAGE_NOTIFICATION_PATHS.history;
}
