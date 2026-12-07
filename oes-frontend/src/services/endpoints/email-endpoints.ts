/**
 * Email templates, email notification history and the student's own email history. CONFIRMED:
 * implemented by the oes-backend `email-templates` and `email-notifications` modules
 * (oes-backend/docs/email-notifications-api.md). Paths are relative to VITE_API_BASE_URL
 * (`…/api/v1`). The frontend never talks to the email provider.
 */
const template = (id: string) => `/admin/email-templates/${encodeURIComponent(id)}`;

export const EMAIL_TEMPLATE_ENDPOINTS = {
  /** GET: event types with placeholders, languages, statuses and field limits. */
  options: '/admin/email-templates/options',
  /** GET ?page&pageSize&q&eventType&language&status&sort; POST creates version 1. */
  list: '/admin/email-templates',
  /** GET one template with its latest version; PUT saves (edits a draft or adds a version). */
  detail: template,
  /** PATCH { status: ACTIVE | INACTIVE, version? }. 422 EMAIL_TEMPLATE_INVALID lists problems. */
  status: (id: string) => `${template(id)}/status`,
  /** GET: version history, newest first. */
  versions: (id: string) => `${template(id)}/versions`,
  /** GET: one version with its content. */
  version: (id: string, version: number) => `${template(id)}/versions/${String(version)}`,
  /** POST { sampleData?, version?, content? }: rendered subject, HTML and text. */
  preview: (id: string) => `${template(id)}/preview`,
  /** POST { eventType, subject, htmlBody, textBody, sampleData? }: preview before the first save. */
  previewDraft: '/admin/email-templates/preview',
  /** POST { recipientEmail, requestId, version? }: sends one marked test email. */
  test: (id: string) => `${template(id)}/test`,
} as const;

export const EMAIL_NOTIFICATION_ENDPOINTS = {
  /** GET: event types and delivery statuses for the filters. */
  options: '/admin/email-notifications/options',
  /** GET ?page&pageSize&sort&q&eventType&recipient&status&from&to&referenceModule&referenceId. */
  list: '/admin/email-notifications',
  /** GET: one notification with delivery attempts and status history. */
  detail: (id: string) => `/admin/email-notifications/${encodeURIComponent(id)}`,
  /** GET ?page&pageSize: the signed-in student's own emails. */
  studentHistory: '/student/email-history',
} as const;
