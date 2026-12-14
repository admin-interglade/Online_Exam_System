/**
 * Engagement campaigns and reminders for non-qualified students (oes-backend
 * docs/engagement-campaigns-api.md, docs/api-contracts/engagement-campaigns.md). Paths are relative
 * to VITE_API_BASE_URL (`.../api/v1`). The organization and the student come from the session:
 * no organization id or student id is ever sent.
 */
const campaign = (id: string) => `/admin/engagement-campaigns/${encodeURIComponent(id)}`;
const student = '/student/engagement';

export const ENGAGEMENT_CAMPAIGN_ENDPOINTS = {
  /** GET ?page&pageSize&status&triggerType&q | POST (201). */
  list: '/admin/engagement-campaigns',
  /** GET: trigger types with their config shapes, channels, template events, limits. */
  options: '/admin/engagement-campaigns/options',
  /** GET (campaign plus its last runs) | PUT (full replace, `version` checked, 409 on conflict). */
  detail: campaign,
  /** PATCH { status: ACTIVE | PAUSED }. */
  status: (id: string) => `${campaign(id)}/status`,
  /** GET ?campaignId&from&to&channel&groupBy: counts and rates only, never personal data. */
  metrics: '/admin/engagement/metrics',
} as const;

export const STUDENT_ENGAGEMENT_ENDPOINTS = {
  /** GET ?page&pageSize&unread: the student's own in-app engagement messages. */
  notifications: `${student}/notifications`,
  /** POST: marks one opened and returns the in-app `link` to go to. */
  openNotification: (id: string) => `${student}/notifications/${encodeURIComponent(id)}/open`,
  /** POST (204): only the client-reportable event types. */
  events: `${student}/events`,
  /** GET | PUT { email, sms, inApp }. */
  preferences: '/student/communication-preferences',
  /** GET: the upcoming scheduled reminders for the next eligible cycle. */
  reattemptReminders: '/student/exams/level-1/reattempt/reminders',
} as const;
