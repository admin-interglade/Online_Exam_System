/**
 * Broadcast announcements and automatic exam reminders. CONFIRMED: implemented by the oes-backend
 * `broadcasts` module (oes-backend/docs/broadcasts-api.md). Paths are relative to
 * VITE_API_BASE_URL (`…/api/v1`). The backend resolves every audience; no student list is ever
 * sent or received.
 */
const broadcast = (id: string) => `/admin/broadcasts/${encodeURIComponent(id)}`;

export const BROADCAST_ENDPOINTS = {
  /** GET: target types, channels, schools, categories, exam levels, time zone, limits. */
  targetOptions: '/admin/broadcasts/target-options',
  /** POST { targetType, schoolIds?, categoryIds?, examLevelIds?, channels }: counts only. */
  preview: '/admin/broadcasts/preview',
  /** GET ?page&pageSize&status&channel&targetType&from&to&q&sort; POST sends now or schedules. */
  list: '/admin/broadcasts',
  /** GET one broadcast; PUT changes a scheduled one. */
  detail: broadcast,
  /** POST {}: cancels a scheduled broadcast before processing starts (409 afterwards). */
  cancel: (id: string) => `${broadcast(id)}/cancel`,
  /** GET: totals, rates and per-channel counts. */
  statistics: (id: string) => `${broadcast(id)}/statistics`,
  /** GET ?page&pageSize&channel: failed and not-sent deliveries with the reason. */
  failedDeliveries: (id: string) => `${broadcast(id)}/failed-deliveries`,
  /** GET / PUT { enabled, intervalsHours, channels }. */
  reminderSettings: '/admin/exam-reminders/settings',
} as const;
