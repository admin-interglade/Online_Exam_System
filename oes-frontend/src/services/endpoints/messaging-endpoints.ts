/**
 * SMS templates, WhatsApp templates, SMS / WhatsApp notification history, channel configuration
 * and a student's own notification preferences and history. CONFIRMED: implemented by the
 * oes-backend `sms-templates` and `message-notifications` modules (oes-backend
 * docs/messaging-api.md). Paths are relative to VITE_API_BASE_URL (`…/api/v1`). The frontend
 * never talks to an SMS or WhatsApp provider, and no endpoint here returns a provider credential.
 */
const smsTemplate = (id: string) => `/admin/sms-templates/${encodeURIComponent(id)}`;
const notification = (id: string) => `/admin/message-notifications/${encodeURIComponent(id)}`;

export const SMS_TEMPLATE_ENDPOINTS = {
  /** GET: event types with placeholders, languages, statuses, limits and `dltRequired`. */
  options: '/admin/sms-templates/options',
  /** POST { eventType, templateText, dltTemplateId?, dltApprovedText?, sampleData? }. */
  previewDraft: '/admin/sms-templates/preview',
  /** GET ?page&pageSize&q&eventType&language&status&sort; POST creates version 1. */
  list: '/admin/sms-templates',
  /** GET one template with its latest version; PUT saves (edits a draft or adds a version). */
  detail: smsTemplate,
  /** PATCH { status: ACTIVE | INACTIVE, version? }. 422 SMS_TEMPLATE_INVALID lists problems. */
  status: (id: string) => `${smsTemplate(id)}/status`,
  /** GET: version history, newest first. */
  versions: (id: string) => `${smsTemplate(id)}/versions`,
  /** POST { sampleData?, version?, content? }: the message rendered with sample data. */
  preview: (id: string) => `${smsTemplate(id)}/preview`,
} as const;

export const WHATSAPP_TEMPLATE_ENDPOINTS = {
  /** GET: the provider's templates with approval status, mapping and the linkable events. */
  list: '/admin/whatsapp-templates',
  /** POST {}: refreshes templates and approval statuses from the provider. */
  sync: '/admin/whatsapp-templates/sync',
  /** PATCH { eventType, variables, isActive }. The approval status is never a request field. */
  detail: (id: string) => `/admin/whatsapp-templates/${encodeURIComponent(id)}`,
} as const;

export const MESSAGE_NOTIFICATION_ENDPOINTS = {
  /** GET: event types, channels, statuses, providers, time zone and `canRetry`. */
  options: '/admin/message-notifications/options',
  /** GET ?eventType&channel&status&provider&recipient&from&to: dashboard metrics. */
  summary: '/admin/message-notifications/summary',
  /** GET ?page&pageSize&sort&q + the summary filters. Phone numbers are always masked. */
  list: '/admin/message-notifications',
  /** GET: one notification with attempts, status history and the email fallback. */
  detail: notification,
  /** POST {}: queues a FAILED notification again. Offered only when `allowedActions` has RETRY. */
  retry: (id: string) => `${notification(id)}/retry`,
} as const;

export const NOTIFICATION_CHANNEL_ENDPOINTS = {
  /** GET the configuration and webhook health; PUT { sms: {...}, whatsapp: { enabled } }. */
  settings: '/admin/notification-channels',
} as const;

export const STUDENT_NOTIFICATION_ENDPOINTS = {
  /** GET / PUT { sms, whatsapp, email, promotional }: the signed-in student's preferences. */
  preferences: '/student/notification-preferences',
  /** GET: channels for the history filter. */
  historyOptions: '/student/notification-history/options',
  /** GET ?page&pageSize&channel&from&to: the signed-in student's own notifications. */
  history: '/student/notification-history',
} as const;
