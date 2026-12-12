import { ApiError } from '@/services/api/api-error';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import {
  type ChannelSettings,
  type CodeLabel,
  type DltStatus,
  type FallbackStatus,
  type HistoryChannel,
  type HistoryStatus,
  type MessageAttempt,
  type MessageChannel,
  type MessageNotification,
  type MessageNotificationOptions,
  type MessageNotificationSummary,
  type MessagePerson,
  type MessagePlaceholder,
  type MessageStatus,
  type MessageStatusChange,
  type MessageSummary,
  type NotificationPreferences,
  type Page,
  type SmsEncoding,
  type SmsPreview,
  type SmsSaveStatus,
  type SmsTemplate,
  type SmsTemplateOptions,
  type SmsTemplateStatus,
  type SmsTemplateSummary,
  type SmsTemplateVersionSummary,
  type SmsValidation,
  type StudentHistoryOptions,
  type StudentNotification,
  type WebhookHealth,
  type WhatsappApprovalStatus,
  type WhatsappTemplate,
  type WhatsappTemplateList,
} from '@/types/messaging';

/*
 * Parsers of the messaging APIs. A missing or malformed required value throws, so a screen shows
 * its error state instead of a guessed status, count or date. Only the fields named here are
 * read: anything else a response might carry never reaches the application state.
 */

export const SMS_TEMPLATE_STATUSES: readonly SmsTemplateStatus[] = ['DRAFT', 'ACTIVE', 'INACTIVE'];
const SAVE_STATUSES: readonly SmsSaveStatus[] = ['DRAFT', 'INACTIVE'];
const ENCODINGS: readonly SmsEncoding[] = ['GSM_7', 'UNICODE'];
export const MESSAGE_CHANNELS: readonly MessageChannel[] = ['SMS', 'WHATSAPP'];
export const MESSAGE_STATUSES: readonly MessageStatus[] = [
  'QUEUED',
  'SENT',
  'DELIVERED',
  'READ',
  'FAILED',
  'EXPIRED',
  'REJECTED',
];
const FALLBACK_STATUSES: readonly FallbackStatus[] = ['NOT_REQUIRED', 'QUEUED', 'SENT', 'FAILED'];
const APPROVAL_STATUSES: readonly WhatsappApprovalStatus[] = [
  'APPROVED',
  'PENDING',
  'REJECTED',
  'PAUSED',
];
const DLT_STATUSES: readonly DltStatus[] = ['NOT_REQUIRED', 'CONFIGURED', 'INCOMPLETE'];
const WEBHOOK_HEALTH: readonly WebhookHealth[] = ['NOT_CONFIGURED', 'WAITING', 'HEALTHY', 'STALE'];
export const HISTORY_CHANNELS: readonly HistoryChannel[] = ['SMS', 'WHATSAPP', 'EMAIL'];
const HISTORY_STATUSES: readonly HistoryStatus[] = [
  ...MESSAGE_STATUSES,
  'BOUNCED',
  'PROCESSING',
  'CANCELLED',
];

/** A string that may legitimately be empty. */
function anyText(value: unknown): string {
  if (typeof value !== 'string') throw new ShapeError();
  return value;
}

const texts = (value: unknown): string[] => list(value).map(text);

function nullableCount(value: unknown): number | null {
  return value === null || value === undefined ? null : count(value);
}

/** A percentage with decimals, or null when there is nothing to divide by. */
function nullableRate(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

/** `{ data: [...], meta: { pagination } }`: the backend's paginated envelope. */
function parsePage<TItem>(
  payload: unknown,
  what: string,
  read: (value: unknown) => TItem,
): Page<TItem> {
  try {
    const raw = record(payload);
    return {
      items: list(raw.data).map(read),
      page: pageMeta(record(raw.meta).pagination),
    };
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
    }
    throw error;
  }
}

function codeLabel(value: unknown): CodeLabel {
  const raw = record(value);
  return { code: text(raw.code), label: text(raw.label) };
}

function person(value: unknown): MessagePerson | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return { id: text(raw.id), name: nullableText(raw.name) };
}

function placeholder(value: unknown): MessagePlaceholder {
  const raw = record(value);
  return {
    name: text(raw.name),
    description: anyText(raw.description),
    required: bool(raw.required),
    sample: anyText(raw.sample),
  };
}

// --- SMS templates ------------------------------------------------------------------------------

function validation(value: unknown): SmsValidation {
  const raw = record(value);
  const dlt = record(raw.dltValidation);
  return {
    valid: bool(raw.valid),
    characterCount: count(raw.characterCount),
    encoding: oneOf(raw.encoding, ENCODINGS),
    segments: count(raw.segments),
    usedPlaceholders: texts(raw.usedPlaceholders),
    unsupportedPlaceholders: texts(raw.unsupportedPlaceholders),
    invalidPlaceholders: texts(raw.invalidPlaceholders),
    missingRequiredPlaceholders: texts(raw.missingRequiredPlaceholders),
    dltValidation: { valid: bool(dlt.valid), message: nullableText(dlt.message) },
  };
}

function templateSummary(value: unknown): SmsTemplateSummary {
  const raw = record(value);
  return {
    id: text(raw.id),
    templateName: text(raw.templateName),
    eventType: text(raw.eventType),
    eventLabel: text(raw.eventLabel),
    language: text(raw.language),
    languageLabel: text(raw.languageLabel),
    version: count(raw.version),
    templateText: anyText(raw.templateText),
    dltTemplateId: nullableText(raw.dltTemplateId),
    status: oneOf(raw.status, SMS_TEMPLATE_STATUSES),
    latestVersionStatus: oneOf(raw.latestVersionStatus, SMS_TEMPLATE_STATUSES),
    activeVersion: nullableCount(raw.activeVersion),
    createdBy: person(raw.createdBy),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
  };
}

function template(value: unknown): SmsTemplate {
  const raw = record(value);
  return {
    ...templateSummary(value),
    dltApprovedText: nullableText(raw.dltApprovedText),
    updatedBy: person(raw.updatedBy),
    validation: validation(raw.validation),
    placeholders: list(raw.placeholders).map(placeholder),
  };
}

function versionSummary(value: unknown): SmsTemplateVersionSummary {
  const raw = record(value);
  return {
    version: count(raw.version),
    templateText: anyText(raw.templateText),
    dltTemplateId: nullableText(raw.dltTemplateId),
    status: oneOf(raw.status, SMS_TEMPLATE_STATUSES),
    isActive: bool(raw.isActive),
    createdBy: person(raw.createdBy),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
    activatedAt: nullableText(raw.activatedAt),
  };
}

export function parseSmsTemplateOptions(payload: unknown): SmsTemplateOptions {
  return parseEnvelope(payload, 'SMS template options', (data) => {
    const raw = record(data);
    const limits = record(raw.limits);
    return {
      eventTypes: list(raw.eventTypes).map((item) => {
        const event = record(item);
        return {
          ...codeLabel(item),
          description: anyText(event.description),
          mandatory: bool(event.mandatory),
          emailFallback: bool(event.emailFallback),
          placeholders: list(event.placeholders).map(placeholder),
        };
      }),
      languages: list(raw.languages).map(codeLabel),
      statuses: list(raw.statuses).map((item) => oneOf(item, SMS_TEMPLATE_STATUSES)),
      saveStatuses: list(raw.saveStatuses).map((item) => oneOf(item, SAVE_STATUSES)),
      dltRequired: bool(raw.dltRequired),
      limits: {
        templateName: count(limits.templateName),
        templateText: count(limits.templateText),
        dltTemplateId: count(limits.dltTemplateId),
        dltApprovedText: count(limits.dltApprovedText),
      },
    };
  });
}

export const parseSmsTemplatePage = (payload: unknown) =>
  parsePage(payload, 'SMS template list', templateSummary);

export const parseSmsTemplate = (payload: unknown) =>
  parseEnvelope(payload, 'SMS template', template);

export const parseSmsTemplateVersions = (payload: unknown) =>
  parseEnvelope(payload, 'SMS template versions', (data) => list(data).map(versionSummary));

export function parseSmsPreview(payload: unknown): SmsPreview {
  return parseEnvelope(payload, 'SMS preview', (data) => {
    const raw = record(data);
    const sampleData: Record<string, string> = {};
    for (const [name, value] of Object.entries(record(raw.sampleData))) {
      sampleData[name] = anyText(value);
    }
    return {
      version: nullableCount(raw.version),
      text: anyText(raw.text),
      characterCount: count(raw.characterCount),
      encoding: oneOf(raw.encoding, ENCODINGS),
      segments: count(raw.segments),
      sampleData,
      unresolvedPlaceholders: texts(raw.unresolvedPlaceholders),
      validation: validation(raw.validation),
    };
  });
}

// --- WhatsApp templates -------------------------------------------------------------------------

function whatsappTemplate(value: unknown): WhatsappTemplate {
  const raw = record(value);
  return {
    templateId: text(raw.templateId),
    templateName: text(raw.templateName),
    language: text(raw.language),
    languageLabel: text(raw.languageLabel),
    body: anyText(raw.body),
    variableCount: count(raw.variableCount),
    approvalStatus: oneOf(raw.approvalStatus, APPROVAL_STATUSES),
    listedByProvider: bool(raw.listedByProvider),
    eventType: nullableText(raw.eventType),
    eventLabel: nullableText(raw.eventLabel),
    variables: texts(raw.variables),
    isActive: bool(raw.isActive),
    activationBlockers: texts(raw.activationBlockers),
    syncedAt: text(raw.syncedAt),
    updatedAt: text(raw.updatedAt),
  };
}

export function parseWhatsappTemplateList(payload: unknown): WhatsappTemplateList {
  return parseEnvelope(payload, 'WhatsApp templates', (data) => {
    const raw = record(data);
    return {
      available: bool(raw.available),
      enabled: bool(raw.enabled),
      provider: nullableText(raw.provider),
      lastSyncedAt: nullableText(raw.lastSyncedAt),
      canManage: bool(raw.canManage),
      templates: list(raw.templates).map(whatsappTemplate),
      eventTypes: list(raw.eventTypes).map((item) => {
        const event = record(item);
        return {
          ...codeLabel(item),
          placeholders: list(event.placeholders).map((entry) => {
            const value = record(entry);
            return {
              name: text(value.name),
              description: anyText(value.description),
              required: bool(value.required),
            };
          }),
        };
      }),
    };
  });
}

export const parseWhatsappTemplate = (payload: unknown) =>
  parseEnvelope(payload, 'WhatsApp template', whatsappTemplate);

// --- notifications ------------------------------------------------------------------------------

function notificationSummary(value: unknown): MessageNotificationSummary {
  const raw = record(value);
  const fallback = record(raw.fallback);
  return {
    notificationId: text(raw.notificationId),
    reference: text(raw.reference),
    eventType: text(raw.eventType),
    eventLabel: text(raw.eventLabel),
    channel: oneOf(raw.channel, MESSAGE_CHANNELS),
    recipientPhone: text(raw.recipientPhone),
    templateName: text(raw.templateName),
    templateVersion: nullableCount(raw.templateVersion),
    provider: nullableText(raw.provider),
    providerMessageId: nullableText(raw.providerMessageId),
    status: oneOf(raw.status, MESSAGE_STATUSES),
    createdAt: text(raw.createdAt),
    sentAt: nullableText(raw.sentAt),
    deliveredAt: nullableText(raw.deliveredAt),
    retryCount: count(raw.retryCount),
    failureReason: nullableText(raw.failureReason),
    fallback: {
      status: oneOf(fallback.status, FALLBACK_STATUSES),
      emailNotificationId: nullableText(fallback.emailNotificationId),
      emailReference: nullableText(fallback.emailReference),
      emailStatus: nullableText(fallback.emailStatus),
      detail: nullableText(fallback.detail),
    },
    // An action this build does not know is not offered.
    allowedActions: list(raw.allowedActions).flatMap((action) =>
      action === 'RETRY' ? ['RETRY' as const] : [],
    ),
  };
}

function attempt(value: unknown): MessageAttempt {
  const raw = record(value);
  return {
    attemptNumber: count(raw.attemptNumber),
    outcome: oneOf(raw.outcome, ['SENT', 'FAILED'] as const),
    provider: nullableText(raw.provider),
    providerMessageId: nullableText(raw.providerMessageId),
    errorCode: nullableText(raw.errorCode),
    errorMessage: nullableText(raw.errorMessage),
    startedAt: text(raw.startedAt),
    finishedAt: text(raw.finishedAt),
  };
}

function statusChange(value: unknown): MessageStatusChange {
  const raw = record(value);
  return {
    fromStatus:
      raw.fromStatus === null || raw.fromStatus === undefined
        ? null
        : oneOf(raw.fromStatus, MESSAGE_STATUSES),
    toStatus: oneOf(raw.toStatus, MESSAGE_STATUSES),
    source: oneOf(raw.source, ['SYSTEM', 'PROVIDER', 'ADMIN'] as const),
    detail: nullableText(raw.detail),
    occurredAt: text(raw.occurredAt),
  };
}

function notification(value: unknown): MessageNotification {
  const raw = record(value);
  const failure = raw.failure === null || raw.failure === undefined ? null : record(raw.failure);
  return {
    ...notificationSummary(value),
    recipientUserId: nullableText(raw.recipientUserId),
    recipientName: nullableText(raw.recipientName),
    language: text(raw.language),
    description: anyText(raw.description),
    sensitive: bool(raw.sensitive),
    referenceModule: nullableText(raw.referenceModule),
    referenceId: nullableText(raw.referenceId),
    queuedAt: text(raw.queuedAt),
    readAt: nullableText(raw.readAt),
    failedAt: nullableText(raw.failedAt),
    expiresAt: nullableText(raw.expiresAt),
    attemptCount: count(raw.attemptCount),
    manualRetryCount: count(raw.manualRetryCount),
    nextAttemptAt: nullableText(raw.nextAttemptAt),
    failure: failure ? { code: text(failure.code), reason: text(failure.reason) } : null,
    attempts: list(raw.attempts).map(attempt),
    statusHistory: list(raw.statusHistory).map(statusChange),
  };
}

export const parseMessageNotificationPage = (payload: unknown) =>
  parsePage(payload, 'notification list', notificationSummary);

export const parseMessageNotification = (payload: unknown) =>
  parseEnvelope(payload, 'notification', notification);

export function parseMessageNotificationOptions(payload: unknown): MessageNotificationOptions {
  return parseEnvelope(payload, 'notification options', (data) => {
    const raw = record(data);
    return {
      eventTypes: list(raw.eventTypes).map(codeLabel),
      channels: list(raw.channels).map(codeLabel),
      statuses: list(raw.statuses).map((item) => oneOf(item, MESSAGE_STATUSES)),
      providers: texts(raw.providers),
      fallbackStatuses: list(raw.fallbackStatuses).map((item) => oneOf(item, FALLBACK_STATUSES)),
      timeZone: text(raw.timeZone),
      canRetry: bool(raw.canRetry),
    };
  });
}

export function parseMessageSummary(payload: unknown): MessageSummary {
  return parseEnvelope(payload, 'notification summary', (data) => {
    const raw = record(data);
    const range = record(raw.range);
    const totals = record(raw.totals);
    return {
      range: { from: text(range.from), to: text(range.to), timeZone: text(range.timeZone) },
      totals: {
        total: count(totals.total),
        smsSent: count(totals.smsSent),
        whatsappSent: count(totals.whatsappSent),
        delivered: count(totals.delivered),
        failed: count(totals.failed),
        pending: count(totals.pending),
        successRate: nullableRate(totals.successRate),
        failureRate: nullableRate(totals.failureRate),
        needsReview: count(totals.needsReview),
      },
      byChannel: list(raw.byChannel).map((item) => {
        const row = record(item);
        return {
          channel: oneOf(row.channel, MESSAGE_CHANNELS),
          label: text(row.label),
          total: count(row.total),
          sent: count(row.sent),
          delivered: count(row.delivered),
          failed: count(row.failed),
          pending: count(row.pending),
          successRate: nullableRate(row.successRate),
        };
      }),
      byStatus: list(raw.byStatus).map((item) => {
        const row = record(item);
        return { status: oneOf(row.status, MESSAGE_STATUSES), count: count(row.count) };
      }),
      daily: list(raw.daily).map((item) => {
        const row = record(item);
        return {
          date: text(row.date),
          total: count(row.total),
          delivered: count(row.delivered),
          failed: count(row.failed),
          pending: count(row.pending),
        };
      }),
    };
  });
}

// --- channel configuration ----------------------------------------------------------------------

export function parseChannelSettings(payload: unknown): ChannelSettings {
  return parseEnvelope(payload, 'channel settings', (data) => {
    const raw = record(data);
    const sms = record(raw.sms);
    const whatsapp = record(raw.whatsapp);
    const webhook = record(raw.webhook);
    return {
      sms: {
        enabled: bool(sms.enabled),
        provider: text(sms.provider),
        senderId: nullableText(sms.senderId),
        dltEntityId: nullableText(sms.dltEntityId),
        dltRequired: bool(sms.dltRequired),
        dltStatus: oneOf(sms.dltStatus, DLT_STATUSES),
        activeTemplateCount: count(sms.activeTemplateCount),
      },
      whatsapp: {
        available: bool(whatsapp.available),
        enabled: bool(whatsapp.enabled),
        provider: nullableText(whatsapp.provider),
        approvedTemplateCount: count(whatsapp.approvedTemplateCount),
        activeTemplateCount: count(whatsapp.activeTemplateCount),
      },
      webhook: {
        status: oneOf(webhook.status, WEBHOOK_HEALTH),
        lastReceivedAt: nullableText(webhook.lastReceivedAt),
        lastProvider: nullableText(webhook.lastProvider),
      },
      updatedAt: nullableText(raw.updatedAt),
      updatedBy: nullableText(raw.updatedBy),
      canManage: bool(raw.canManage),
    };
  });
}

// --- student ------------------------------------------------------------------------------------

export function parsePreferences(payload: unknown): NotificationPreferences {
  return parseEnvelope(payload, 'notification preferences', (data) => {
    const raw = record(data);
    const preferences = record(raw.preferences);
    return {
      preferences: {
        sms: bool(preferences.sms),
        whatsapp: bool(preferences.whatsapp),
        email: bool(preferences.email),
        promotional: bool(preferences.promotional),
      },
      mandatory: list(raw.mandatory).map((item) => {
        const event = record(item);
        return { ...codeLabel(item), description: anyText(event.description) };
      }),
      unavailableChannels: list(raw.unavailableChannels).map((item) =>
        oneOf(item, MESSAGE_CHANNELS),
      ),
      updatedAt: nullableText(raw.updatedAt),
    };
  });
}

function studentNotification(value: unknown): StudentNotification {
  const raw = record(value);
  return {
    id: text(raw.id),
    eventType: text(raw.eventType),
    eventLabel: text(raw.eventLabel),
    channel: oneOf(raw.channel, HISTORY_CHANNELS),
    recipient: text(raw.recipient),
    status: oneOf(raw.status, HISTORY_STATUSES),
    description: anyText(raw.description),
    sentAt: nullableText(raw.sentAt),
    createdAt: text(raw.createdAt),
  };
}

export const parseStudentNotificationPage = (payload: unknown) =>
  parsePage(payload, 'notification history', studentNotification);

export function parseStudentHistoryOptions(payload: unknown): StudentHistoryOptions {
  return parseEnvelope(payload, 'notification history options', (data) => {
    const raw = record(data);
    return { channels: list(raw.channels).map(codeLabel), timeZone: text(raw.timeZone) };
  });
}
