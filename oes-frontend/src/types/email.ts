/** Models of email templates and email notification history (oes-backend email modules). */

export interface PageMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface Page<TItem> {
  items: TItem[];
  page: PageMeta;
}

export interface SortOrder<TField extends string> {
  field: TField;
  direction: 'asc' | 'desc';
}

// --- templates ----------------------------------------------------------------------------------

export type TemplateStatus = 'DRAFT' | 'ACTIVE' | 'INACTIVE';
/** What a save may ask for. A template becomes ACTIVE only through the status action. */
export type TemplateSaveStatus = 'DRAFT' | 'INACTIVE';
export type TemplateBodyField = 'htmlBody' | 'textBody';

export interface EmailPerson {
  id: string;
  name: string | null;
}

export interface EmailPlaceholder {
  name: string;
  description: string;
  required: boolean;
  sample: string;
}

/** The backend's placeholder check. `valid` decides whether the template may be activated. */
export interface TemplateValidation {
  valid: boolean;
  usedPlaceholders: string[];
  unsupportedPlaceholders: string[];
  invalidPlaceholders: string[];
  missingRequiredPlaceholders: { name: string; missingIn: TemplateBodyField[] }[];
}

export interface EmailTemplateSummary {
  id: string;
  templateName: string;
  eventType: string;
  eventLabel: string;
  language: string;
  languageLabel: string;
  /** The latest version: the one an edit continues from. */
  version: number;
  subject: string;
  /** ACTIVE while any version is active; otherwise the latest version's status. */
  status: TemplateStatus;
  latestVersionStatus: TemplateStatus;
  /** The version new emails are created with, or null. */
  activeVersion: number | null;
  createdBy: EmailPerson | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmailTemplate extends EmailTemplateSummary {
  htmlBody: string;
  textBody: string;
  updatedBy: EmailPerson | null;
  validation: TemplateValidation;
  placeholders: EmailPlaceholder[];
}

export interface EmailTemplateVersionSummary {
  version: number;
  subject: string;
  status: TemplateStatus;
  isActive: boolean;
  createdBy: EmailPerson | null;
  createdAt: string;
  updatedAt: string;
  activatedAt: string | null;
}

export interface EmailTemplateVersion extends EmailTemplateVersionSummary {
  htmlBody: string;
  textBody: string;
  validation: TemplateValidation;
}

export interface EmailEventOption {
  code: string;
  label: string;
  description: string;
  placeholders: EmailPlaceholder[];
}

export interface EmailTemplateOptions {
  eventTypes: EmailEventOption[];
  languages: { code: string; label: string }[];
  statuses: TemplateStatus[];
  saveStatuses: TemplateSaveStatus[];
  limits: { templateName: number; subject: number; htmlBody: number; textBody: number };
}

export interface TemplateContent {
  subject: string;
  htmlBody: string;
  textBody: string;
}

export interface EmailTemplateInput extends TemplateContent {
  templateName: string;
  eventType: string;
  language: string;
  status: TemplateSaveStatus;
}

export interface EmailTemplateUpdate extends TemplateContent {
  templateName: string;
  status: TemplateSaveStatus;
  /** The latest version the editor loaded; the backend refuses when it has moved on. */
  baseVersion: number;
}

export type TemplateSortField = 'templateName' | 'eventType' | 'createdAt' | 'updatedAt';

export interface EmailTemplateListQuery {
  q: string;
  eventType: string | null;
  language: string | null;
  status: TemplateStatus | null;
  page: number;
  pageSize: number;
  sort: SortOrder<TemplateSortField>;
}

/** What to preview: a saved version, or content that is still being edited. */
export type PreviewRequest =
  | { kind: 'saved'; templateId: string; version?: number }
  | { kind: 'content'; templateId: string | null; eventType: string; content: TemplateContent };

export interface EmailPreview {
  /** The saved version rendered; null for unsaved content. */
  version: number | null;
  subject: string;
  html: string;
  text: string;
  sampleData: Record<string, string>;
  /** Placeholders without a sample value; shown as `[name]`. */
  unresolvedPlaceholders: string[];
  validation: TemplateValidation;
}

export interface TestEmailRequest {
  recipientEmail: string;
  /** One id per confirmed send, so a repeated request sends one email. */
  requestId: string;
  version?: number;
}

export interface TestEmailResult {
  status: 'SENT';
  recipientEmail: string;
  subject: string;
  version: number;
  sentAt: string;
  replayed: boolean;
}

// --- notifications ------------------------------------------------------------------------------

export type DeliveryStatus =
  'QUEUED' | 'PROCESSING' | 'SENT' | 'DELIVERED' | 'BOUNCED' | 'FAILED' | 'CANCELLED';

export interface EmailNotificationSummary {
  notificationId: string;
  reference: string;
  eventType: string;
  eventLabel: string;
  recipientEmail: string;
  recipientName: string | null;
  templateName: string;
  templateVersion: number;
  subject: string;
  status: DeliveryStatus;
  provider: string | null;
  retryCount: number;
  createdAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
}

export interface DeliveryAttempt {
  attemptNumber: number;
  outcome: 'SENT' | 'FAILED';
  provider: string | null;
  providerMessageId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string;
}

export interface StatusChange {
  fromStatus: DeliveryStatus | null;
  toStatus: DeliveryStatus;
  source: 'SYSTEM' | 'PROVIDER' | 'ADMIN';
  detail: string | null;
  occurredAt: string;
}

export interface EmailNotification extends EmailNotificationSummary {
  recipientUserId: string | null;
  templateId: string;
  language: string;
  providerMessageId: string | null;
  referenceModule: string | null;
  referenceId: string | null;
  queuedAt: string;
  bouncedAt: string | null;
  failedAt: string | null;
  cancelledAt: string | null;
  attemptCount: number;
  nextAttemptAt: string | null;
  failure: { code: string; reason: string } | null;
  /** Oldest first. */
  attempts: DeliveryAttempt[];
  /** Oldest first. */
  statusHistory: StatusChange[];
}

export interface EmailNotificationOptions {
  eventTypes: { code: string; label: string }[];
  statuses: DeliveryStatus[];
  timeZone: string;
}

export type NotificationSortField = 'createdAt' | 'sentAt';

export interface EmailNotificationListQuery {
  q: string;
  eventType: string | null;
  recipient: string;
  status: DeliveryStatus | null;
  /** ISO days (`YYYY-MM-DD`), creation date in the organization time zone. */
  from: string | null;
  to: string | null;
  referenceModule: string;
  referenceId: string;
  page: number;
  pageSize: number;
  sort: SortOrder<NotificationSortField>;
}

/** A student's own email: no provider, failure or reference details. */
export interface StudentEmail {
  id: string;
  eventType: string;
  eventLabel: string;
  subject: string;
  status: DeliveryStatus;
  sentAt: string | null;
  createdAt: string;
}
