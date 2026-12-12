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
  type DeliveryAttempt,
  type DeliveryStatus,
  type EmailNotification,
  type EmailNotificationOptions,
  type EmailNotificationSummary,
  type EmailPerson,
  type EmailPlaceholder,
  type EmailPreview,
  type EmailTemplate,
  type EmailTemplateOptions,
  type EmailTemplateSummary,
  type EmailTemplateVersion,
  type EmailTemplateVersionSummary,
  type Page,
  type StatusChange,
  type StudentEmail,
  type TemplateBodyField,
  type TemplateSaveStatus,
  type TemplateStatus,
  type TemplateValidation,
  type TestEmailResult,
} from '@/types/email';

/*
 * Parsers of the email APIs. A missing or malformed required value throws, so a screen shows its
 * error state instead of a guessed status, version or date.
 */

export const TEMPLATE_STATUSES: readonly TemplateStatus[] = ['DRAFT', 'ACTIVE', 'INACTIVE'];
export const SAVE_STATUSES: readonly TemplateSaveStatus[] = ['DRAFT', 'INACTIVE'];
export const DELIVERY_STATUSES: readonly DeliveryStatus[] = [
  'QUEUED',
  'PROCESSING',
  'SENT',
  'DELIVERED',
  'BOUNCED',
  'FAILED',
  'CANCELLED',
];
const BODY_FIELDS: readonly TemplateBodyField[] = ['htmlBody', 'textBody'];

/** A string that may legitimately be empty (rendered output, for example). */
function anyText(value: unknown): string {
  if (typeof value !== 'string') throw new ShapeError();
  return value;
}

const texts = (value: unknown): string[] => list(value).map(text);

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

function person(value: unknown): EmailPerson | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return { id: text(raw.id), name: nullableText(raw.name) };
}

function placeholder(value: unknown): EmailPlaceholder {
  const raw = record(value);
  return {
    name: text(raw.name),
    description: anyText(raw.description),
    required: bool(raw.required),
    sample: anyText(raw.sample),
  };
}

function validation(value: unknown): TemplateValidation {
  const raw = record(value);
  return {
    valid: bool(raw.valid),
    usedPlaceholders: texts(raw.usedPlaceholders),
    unsupportedPlaceholders: texts(raw.unsupportedPlaceholders),
    invalidPlaceholders: texts(raw.invalidPlaceholders),
    missingRequiredPlaceholders: list(raw.missingRequiredPlaceholders).map((item) => {
      const entry = record(item);
      return {
        name: text(entry.name),
        missingIn: list(entry.missingIn).map((field) => oneOf(field, BODY_FIELDS)),
      };
    }),
  };
}

function nullableCount(value: unknown): number | null {
  return value === null || value === undefined ? null : count(value);
}

function templateSummary(value: unknown): EmailTemplateSummary {
  const raw = record(value);
  return {
    id: text(raw.id),
    templateName: text(raw.templateName),
    eventType: text(raw.eventType),
    eventLabel: text(raw.eventLabel),
    language: text(raw.language),
    languageLabel: text(raw.languageLabel),
    version: count(raw.version),
    subject: text(raw.subject),
    status: oneOf(raw.status, TEMPLATE_STATUSES),
    latestVersionStatus: oneOf(raw.latestVersionStatus, TEMPLATE_STATUSES),
    activeVersion: nullableCount(raw.activeVersion),
    createdBy: person(raw.createdBy),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
  };
}

function template(value: unknown): EmailTemplate {
  const raw = record(value);
  return {
    ...templateSummary(raw),
    htmlBody: anyText(raw.htmlBody),
    textBody: anyText(raw.textBody),
    updatedBy: person(raw.updatedBy),
    validation: validation(raw.validation),
    placeholders: list(raw.placeholders).map(placeholder),
  };
}

function versionSummary(value: unknown): EmailTemplateVersionSummary {
  const raw = record(value);
  return {
    version: count(raw.version),
    subject: text(raw.subject),
    status: oneOf(raw.status, TEMPLATE_STATUSES),
    isActive: bool(raw.isActive),
    createdBy: person(raw.createdBy),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
    activatedAt: nullableText(raw.activatedAt),
  };
}

export function parseTemplatePage(payload: unknown): Page<EmailTemplateSummary> {
  return parsePage(payload, 'email template list', templateSummary);
}

export function parseTemplate(payload: unknown): EmailTemplate {
  return parseEnvelope(payload, 'email template', template);
}

export function parseTemplateVersions(payload: unknown): EmailTemplateVersionSummary[] {
  return parseEnvelope(payload, 'email template versions', (data) =>
    list(data).map(versionSummary),
  );
}

export function parseTemplateVersion(payload: unknown): EmailTemplateVersion {
  return parseEnvelope(payload, 'email template version', (data) => {
    const raw = record(data);
    return {
      ...versionSummary(raw),
      htmlBody: anyText(raw.htmlBody),
      textBody: anyText(raw.textBody),
      validation: validation(raw.validation),
    };
  });
}

export function parseTemplateOptions(payload: unknown): EmailTemplateOptions {
  return parseEnvelope(payload, 'email template options', (data) => {
    const raw = record(data);
    const limits = record(raw.limits);
    return {
      eventTypes: list(raw.eventTypes).map((item) => {
        const event = record(item);
        return {
          code: text(event.code),
          label: text(event.label),
          description: anyText(event.description),
          placeholders: list(event.placeholders).map(placeholder),
        };
      }),
      languages: list(raw.languages).map((item) => {
        const language = record(item);
        return { code: text(language.code), label: text(language.label) };
      }),
      statuses: list(raw.statuses).map((status) => oneOf(status, TEMPLATE_STATUSES)),
      saveStatuses: list(raw.saveStatuses).map((status) => oneOf(status, SAVE_STATUSES)),
      limits: {
        templateName: count(limits.templateName),
        subject: count(limits.subject),
        htmlBody: count(limits.htmlBody),
        textBody: count(limits.textBody),
      },
    };
  });
}

export function parsePreview(payload: unknown): EmailPreview {
  return parseEnvelope(payload, 'email preview', (data) => {
    const raw = record(data);
    return {
      version: nullableCount(raw.version),
      subject: anyText(raw.subject),
      html: anyText(raw.html),
      text: anyText(raw.text),
      sampleData: Object.fromEntries(
        Object.entries(record(raw.sampleData)).map(([name, value]) => [name, anyText(value)]),
      ),
      unresolvedPlaceholders: texts(raw.unresolvedPlaceholders),
      validation: validation(raw.validation),
    };
  });
}

export function parseTestResult(payload: unknown): TestEmailResult {
  return parseEnvelope(payload, 'test email', (data) => {
    const raw = record(data);
    return {
      status: oneOf(raw.status, ['SENT'] as const),
      recipientEmail: text(raw.recipientEmail),
      subject: text(raw.subject),
      version: count(raw.version),
      sentAt: text(raw.sentAt),
      replayed: bool(raw.replayed),
    };
  });
}

function notificationSummary(value: unknown): EmailNotificationSummary {
  const raw = record(value);
  return {
    notificationId: text(raw.notificationId),
    reference: text(raw.reference),
    eventType: text(raw.eventType),
    eventLabel: text(raw.eventLabel),
    recipientEmail: text(raw.recipientEmail),
    recipientName: nullableText(raw.recipientName),
    templateName: text(raw.templateName),
    templateVersion: count(raw.templateVersion),
    subject: anyText(raw.subject),
    status: oneOf(raw.status, DELIVERY_STATUSES),
    provider: nullableText(raw.provider),
    retryCount: count(raw.retryCount),
    createdAt: text(raw.createdAt),
    sentAt: nullableText(raw.sentAt),
    deliveredAt: nullableText(raw.deliveredAt),
  };
}

function attempt(value: unknown): DeliveryAttempt {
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

function statusChange(value: unknown): StatusChange {
  const raw = record(value);
  return {
    fromStatus:
      raw.fromStatus === null || raw.fromStatus === undefined
        ? null
        : oneOf(raw.fromStatus, DELIVERY_STATUSES),
    toStatus: oneOf(raw.toStatus, DELIVERY_STATUSES),
    source: oneOf(raw.source, ['SYSTEM', 'PROVIDER', 'ADMIN'] as const),
    detail: nullableText(raw.detail),
    occurredAt: text(raw.occurredAt),
  };
}

export function parseNotificationPage(payload: unknown): Page<EmailNotificationSummary> {
  return parsePage(payload, 'email notification list', notificationSummary);
}

export function parseNotification(payload: unknown): EmailNotification {
  return parseEnvelope(payload, 'email notification', (data) => {
    const raw = record(data);
    const failure = raw.failure === null || raw.failure === undefined ? null : record(raw.failure);
    return {
      ...notificationSummary(raw),
      recipientUserId: nullableText(raw.recipientUserId),
      templateId: text(raw.templateId),
      language: text(raw.language),
      providerMessageId: nullableText(raw.providerMessageId),
      referenceModule: nullableText(raw.referenceModule),
      referenceId: nullableText(raw.referenceId),
      queuedAt: text(raw.queuedAt),
      bouncedAt: nullableText(raw.bouncedAt),
      failedAt: nullableText(raw.failedAt),
      cancelledAt: nullableText(raw.cancelledAt),
      attemptCount: count(raw.attemptCount),
      nextAttemptAt: nullableText(raw.nextAttemptAt),
      failure: failure ? { code: text(failure.code), reason: text(failure.reason) } : null,
      attempts: list(raw.attempts).map(attempt),
      statusHistory: list(raw.statusHistory).map(statusChange),
    };
  });
}

export function parseNotificationOptions(payload: unknown): EmailNotificationOptions {
  return parseEnvelope(payload, 'email notification options', (data) => {
    const raw = record(data);
    return {
      eventTypes: list(raw.eventTypes).map((item) => {
        const event = record(item);
        return { code: text(event.code), label: text(event.label) };
      }),
      statuses: list(raw.statuses).map((status) => oneOf(status, DELIVERY_STATUSES)),
      timeZone: text(raw.timeZone),
    };
  });
}

export function parseStudentEmailPage(payload: unknown): Page<StudentEmail> {
  return parsePage(payload, 'email history', (value) => {
    const raw = record(value);
    return {
      id: text(raw.id),
      eventType: text(raw.eventType),
      eventLabel: text(raw.eventLabel),
      subject: anyText(raw.subject),
      status: oneOf(raw.status, DELIVERY_STATUSES),
      sentAt: nullableText(raw.sentAt),
      createdAt: text(raw.createdAt),
    };
  });
}
