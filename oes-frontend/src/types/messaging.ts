import { type Page, type PageMeta, type SortOrder } from './email';

/** Models of SMS / WhatsApp templates, notifications, channels and preferences (oes-backend). */

export type { Page, PageMeta, SortOrder };

export interface CodeLabel {
  code: string;
  label: string;
}

// --- SMS templates ------------------------------------------------------------------------------

export type SmsTemplateStatus = 'DRAFT' | 'ACTIVE' | 'INACTIVE';
/** What a save may ask for. A template becomes ACTIVE only through the status action. */
export type SmsSaveStatus = 'DRAFT' | 'INACTIVE';
export type SmsEncoding = 'GSM_7' | 'UNICODE';

export interface MessagePerson {
  id: string;
  name: string | null;
}

export interface MessagePlaceholder {
  name: string;
  description: string;
  required: boolean;
  sample: string;
}

/** The backend's check. `valid` decides whether the template may be activated. */
export interface SmsValidation {
  valid: boolean;
  /** Of the message rendered with sample values, as an operator counts it. */
  characterCount: number;
  encoding: SmsEncoding;
  segments: number;
  usedPlaceholders: string[];
  unsupportedPlaceholders: string[];
  invalidPlaceholders: string[];
  missingRequiredPlaceholders: string[];
  dltValidation: { valid: boolean; message: string | null };
}

export interface SmsTemplateSummary {
  id: string;
  templateName: string;
  eventType: string;
  eventLabel: string;
  language: string;
  languageLabel: string;
  /** The latest version: the one an edit continues from. */
  version: number;
  templateText: string;
  dltTemplateId: string | null;
  /** ACTIVE while any version is active; otherwise the latest version's status. */
  status: SmsTemplateStatus;
  latestVersionStatus: SmsTemplateStatus;
  activeVersion: number | null;
  createdBy: MessagePerson | null;
  createdAt: string;
  updatedAt: string;
}

export interface SmsTemplate extends SmsTemplateSummary {
  dltApprovedText: string | null;
  updatedBy: MessagePerson | null;
  validation: SmsValidation;
  placeholders: MessagePlaceholder[];
}

export interface SmsTemplateVersionSummary {
  version: number;
  templateText: string;
  dltTemplateId: string | null;
  status: SmsTemplateStatus;
  isActive: boolean;
  createdBy: MessagePerson | null;
  createdAt: string;
  updatedAt: string;
  activatedAt: string | null;
}

export interface SmsEventType extends CodeLabel {
  description: string;
  /** Students cannot opt out of this event. */
  mandatory: boolean;
  /** A failed message of this event is repeated as an email. */
  emailFallback: boolean;
  placeholders: MessagePlaceholder[];
}

export interface SmsTemplateOptions {
  eventTypes: SmsEventType[];
  languages: CodeLabel[];
  statuses: SmsTemplateStatus[];
  saveStatuses: SmsSaveStatus[];
  /** Whether a DLT template ID is mandatory before activation. */
  dltRequired: boolean;
  limits: {
    templateName: number;
    templateText: number;
    dltTemplateId: number;
    dltApprovedText: number;
  };
}

export interface SmsContent {
  templateText: string;
  dltTemplateId: string | null;
  dltApprovedText: string | null;
}

export interface SmsTemplateInput extends SmsContent {
  templateName?: string;
  eventType: string;
  language: string;
  status: SmsSaveStatus;
}

export interface SmsTemplateUpdate extends SmsContent {
  templateName?: string;
  status: SmsSaveStatus;
  /** The version the editor loaded; a newer one on the server answers 409. */
  baseVersion: number;
}

export interface SmsPreview {
  /** The saved version that was rendered; null for unsaved content. */
  version: number | null;
  text: string;
  characterCount: number;
  encoding: SmsEncoding;
  segments: number;
  sampleData: Record<string, string>;
  /** Placeholders without a sample value; they appear as `[name]` in the text. */
  unresolvedPlaceholders: string[];
  validation: SmsValidation;
}

export type SmsPreviewRequest =
  | { kind: 'saved'; templateId: string; version?: number }
  | { kind: 'content'; templateId: string | null; eventType: string; content: SmsContent };

export type SmsTemplateSortField = 'templateName' | 'eventType' | 'createdAt' | 'updatedAt';

export interface SmsTemplateListQuery {
  q: string;
  eventType: string | null;
  language: string | null;
  status: SmsTemplateStatus | null;
  page: number;
  pageSize: number;
  sort: SortOrder<SmsTemplateSortField>;
}

// --- WhatsApp templates -------------------------------------------------------------------------

export type WhatsappApprovalStatus = 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED';

export interface WhatsappTemplate {
  templateId: string;
  templateName: string;
  language: string;
  languageLabel: string;
  body: string;
  variableCount: number;
  /** Reported by the provider. The frontend never sets it. */
  approvalStatus: WhatsappApprovalStatus;
  listedByProvider: boolean;
  eventType: string | null;
  eventLabel: string | null;
  variables: string[];
  isActive: boolean;
  /** Why the template cannot be activated now; empty when it can. */
  activationBlockers: string[];
  syncedAt: string;
  updatedAt: string;
}

export interface WhatsappEventType extends CodeLabel {
  placeholders: { name: string; description: string; required: boolean }[];
}

export interface WhatsappTemplateList {
  /** Whether this deployment has a WhatsApp integration at all. */
  available: boolean;
  enabled: boolean;
  provider: string | null;
  lastSyncedAt: string | null;
  canManage: boolean;
  templates: WhatsappTemplate[];
  eventTypes: WhatsappEventType[];
}

export interface WhatsappTemplateMapping {
  eventType: string | null;
  variables: string[];
  isActive: boolean;
}

// --- notifications ------------------------------------------------------------------------------

export type MessageChannel = 'SMS' | 'WHATSAPP';
export type MessageStatus =
  'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'EXPIRED' | 'REJECTED';
export type FallbackStatus = 'NOT_REQUIRED' | 'QUEUED' | 'SENT' | 'FAILED';
export type MessageAction = 'RETRY';

export interface MessageFallback {
  status: FallbackStatus;
  emailNotificationId: string | null;
  emailReference: string | null;
  emailStatus: string | null;
  detail: string | null;
}

export interface MessageNotificationSummary {
  notificationId: string;
  reference: string;
  eventType: string;
  eventLabel: string;
  channel: MessageChannel;
  /** Masked by the backend: only the last four digits. */
  recipientPhone: string;
  templateName: string;
  templateVersion: number | null;
  provider: string | null;
  providerMessageId: string | null;
  status: MessageStatus;
  createdAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  retryCount: number;
  failureReason: string | null;
  fallback: MessageFallback;
  /** What the signed-in user may do now. A retry is offered only when this lists it. */
  allowedActions: MessageAction[];
}

export interface MessageAttempt {
  attemptNumber: number;
  outcome: 'SENT' | 'FAILED';
  provider: string | null;
  providerMessageId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string;
}

export interface MessageStatusChange {
  fromStatus: MessageStatus | null;
  toStatus: MessageStatus;
  source: 'SYSTEM' | 'PROVIDER' | 'ADMIN';
  detail: string | null;
  occurredAt: string;
}

export interface MessageNotification extends MessageNotificationSummary {
  recipientUserId: string | null;
  recipientName: string | null;
  language: string;
  description: string;
  /** The event's values are secret (a one-time password) and are never shown or stored. */
  sensitive: boolean;
  referenceModule: string | null;
  referenceId: string | null;
  queuedAt: string;
  readAt: string | null;
  failedAt: string | null;
  expiresAt: string | null;
  attemptCount: number;
  manualRetryCount: number;
  nextAttemptAt: string | null;
  failure: { code: string; reason: string } | null;
  attempts: MessageAttempt[];
  statusHistory: MessageStatusChange[];
}

export interface MessageNotificationOptions {
  eventTypes: CodeLabel[];
  channels: CodeLabel[];
  statuses: MessageStatus[];
  providers: string[];
  fallbackStatuses: FallbackStatus[];
  timeZone: string;
  canRetry: boolean;
}

export interface MessageFilters {
  eventType: string | null;
  channel: MessageChannel | null;
  status: MessageStatus | null;
  provider: string | null;
  /** A user id, or digits of the phone number. */
  recipient: string;
  from: string | null;
  to: string | null;
}

export type MessageSortField = 'createdAt' | 'sentAt';

export interface MessageNotificationListQuery extends MessageFilters {
  q: string;
  page: number;
  pageSize: number;
  sort: SortOrder<MessageSortField>;
}

export interface MessageSummary {
  range: { from: string; to: string; timeZone: string };
  totals: {
    total: number;
    smsSent: number;
    whatsappSent: number;
    delivered: number;
    failed: number;
    pending: number;
    successRate: number | null;
    failureRate: number | null;
    needsReview: number;
  };
  byChannel: {
    channel: MessageChannel;
    label: string;
    total: number;
    sent: number;
    delivered: number;
    failed: number;
    pending: number;
    successRate: number | null;
  }[];
  byStatus: { status: MessageStatus; count: number }[];
  daily: { date: string; total: number; delivered: number; failed: number; pending: number }[];
}

// --- channel configuration ----------------------------------------------------------------------

export type DltStatus = 'NOT_REQUIRED' | 'CONFIGURED' | 'INCOMPLETE';
export type WebhookHealth = 'NOT_CONFIGURED' | 'WAITING' | 'HEALTHY' | 'STALE';

/** Only names, switches and health. The backend never returns a provider credential. */
export interface ChannelSettings {
  sms: {
    enabled: boolean;
    provider: string;
    senderId: string | null;
    dltEntityId: string | null;
    dltRequired: boolean;
    dltStatus: DltStatus;
    activeTemplateCount: number;
  };
  whatsapp: {
    available: boolean;
    enabled: boolean;
    provider: string | null;
    approvedTemplateCount: number;
    activeTemplateCount: number;
  };
  webhook: { status: WebhookHealth; lastReceivedAt: string | null; lastProvider: string | null };
  updatedAt: string | null;
  updatedBy: string | null;
  canManage: boolean;
}

/** The only fields the backend lets an administrator change. */
export interface ChannelSettingsInput {
  sms: { enabled: boolean; senderId: string | null; dltEntityId: string | null };
  whatsapp: { enabled: boolean };
}

// --- student ------------------------------------------------------------------------------------

export interface PreferenceValues {
  sms: boolean;
  whatsapp: boolean;
  email: boolean;
  promotional: boolean;
}

export interface NotificationPreferences {
  preferences: PreferenceValues;
  /** Always sent, whatever the preferences say. Shown separately; not switches. */
  mandatory: { code: string; label: string; description: string }[];
  unavailableChannels: MessageChannel[];
  updatedAt: string | null;
}

export type HistoryChannel = 'SMS' | 'WHATSAPP' | 'EMAIL';
export type HistoryStatus = MessageStatus | 'BOUNCED' | 'PROCESSING' | 'CANCELLED';

export interface StudentNotification {
  id: string;
  eventType: string;
  eventLabel: string;
  channel: HistoryChannel;
  /** Masked phone number or email address. */
  recipient: string;
  status: HistoryStatus;
  description: string;
  sentAt: string | null;
  createdAt: string;
}

export interface StudentHistoryQuery {
  channel: HistoryChannel | null;
  from: string | null;
  to: string | null;
  page: number;
  pageSize: number;
}

export interface StudentHistoryOptions {
  channels: CodeLabel[];
  timeZone: string;
}
