import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import { EMAIL_EVENT_TYPES, emailEventLabel } from '../email-templates/index.js';

import { EmailNotificationsRepository } from './email-notifications.repository.js';
import { DELIVERY_STATUSES } from './email-notifications.rules.js';
import type {
  ListNotificationsQuery,
  NotificationDto,
  NotificationSummaryDto,
  StudentEmailDto,
  StudentHistoryQuery,
} from './email-notifications.schemas.js';
import type { EmailNotificationRow } from './email-notifications.tables.js';

const iso = (value: Date | null) => value?.toISOString() ?? null;

function toSummary(row: EmailNotificationRow): NotificationSummaryDto {
  return {
    notificationId: row.id,
    reference: row.reference,
    eventType: row.event_type,
    eventLabel: emailEventLabel(row.event_type),
    recipientEmail: row.recipient_email,
    recipientName: row.recipient_name,
    templateName: row.template_name,
    templateVersion: row.template_version,
    subject: row.subject,
    status: row.status,
    provider: row.provider,
    retryCount: row.retry_count,
    createdAt: row.created_at.toISOString(),
    sentAt: iso(row.sent_at),
    deliveredAt: iso(row.delivered_at),
  };
}

/**
 * Email notification history.
 *
 * Administrators (Organization Admin, Portal Admin) read their organization's emails with the
 * delivery details. The placeholder values of an email are never returned: they can hold links
 * and personal data that the history does not need.
 *
 * Students read only their own emails, and only the event, subject, status and dates: nothing
 * about the provider, the failure or the business record. The owner is always the signed-in
 * user; no request field chooses whose history is read.
 */
export class EmailNotificationsService {
  constructor(
    private readonly deps: { readonly db: Kysely<Database>; readonly timeZone: string },
  ) {}

  private repository() {
    return new EmailNotificationsRepository(this.deps.db);
  }

  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  async options(principal: Principal) {
    const organizationId = this.organizationOf(principal);
    const stored = await this.repository().eventTypes(organizationId);
    const codes = [...new Set<string>([...EMAIL_EVENT_TYPES, ...stored])];
    return {
      eventTypes: codes.map((code) => ({ code, label: emailEventLabel(code) })),
      statuses: [...DELIVERY_STATUSES],
      timeZone: this.deps.timeZone,
    };
  }

  async list(principal: Principal, query: ListNotificationsQuery) {
    const organizationId = this.organizationOf(principal);
    const { rows, total } = await this.repository().list(
      organizationId,
      {
        q: query.q,
        eventType: query.eventType,
        recipient: query.recipient,
        status: query.status,
        from: query.from,
        to: query.to,
        referenceModule: query.referenceModule,
        referenceId: query.referenceId,
      },
      this.deps.timeZone,
      query.sort,
      toLimitOffset(query),
    );
    return { items: rows.map(toSummary), pagination: buildPageMeta(query, total) };
  }

  async get(principal: Principal, id: string): Promise<NotificationDto> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const row = await repository.find(organizationId, id);
    if (!row) throw AppError.notFound('email notification');
    const [attempts, events] = await Promise.all([
      repository.attempts(row.id),
      repository.events(row.id),
    ]);
    const failed = row.status === 'FAILED' || row.status === 'BOUNCED';
    return {
      ...toSummary(row),
      recipientUserId: row.recipient_user_id,
      templateId: row.template_id,
      language: row.language,
      providerMessageId: row.provider_message_id,
      referenceModule: row.reference_module,
      referenceId: row.reference_id,
      queuedAt: row.queued_at.toISOString(),
      bouncedAt: iso(row.bounced_at),
      failedAt: iso(row.failed_at),
      cancelledAt: iso(row.cancelled_at),
      attemptCount: row.attempts,
      nextAttemptAt: row.status === 'QUEUED' ? row.next_attempt_at.toISOString() : null,
      // While queued for a retry, the last attempt's problem is the reason for the delay.
      failure:
        (failed || row.status === 'QUEUED') && row.failure_code
          ? {
              code: row.failure_code,
              reason: row.failure_reason ?? 'No further detail was recorded.',
            }
          : null,
      attempts: attempts.map((attempt) => ({
        attemptNumber: attempt.attempt_number,
        outcome: attempt.outcome,
        provider: attempt.provider,
        providerMessageId: attempt.provider_message_id,
        errorCode: attempt.error_code,
        errorMessage: attempt.error_message,
        startedAt: attempt.started_at.toISOString(),
        finishedAt: attempt.finished_at.toISOString(),
      })),
      statusHistory: events.map((event) => ({
        fromStatus: event.from_status,
        toStatus: event.to_status,
        source: event.source,
        detail: event.detail,
        occurredAt: event.occurred_at.toISOString(),
      })),
    };
  }

  /** The signed-in user's own emails, newest first. */
  async ownHistory(principal: Principal, query: StudentHistoryQuery) {
    const { rows, total } = await this.repository().listForUser(
      principal.userId,
      toLimitOffset(query),
    );
    const items: StudentEmailDto[] = rows.map((row) => ({
      id: row.id,
      eventType: row.event_type,
      eventLabel: emailEventLabel(row.event_type),
      subject: row.subject,
      status: row.status,
      sentAt: iso(row.sent_at),
      createdAt: row.created_at.toISOString(),
    }));
    return { items, pagination: buildPageMeta(query, total) };
  }
}
