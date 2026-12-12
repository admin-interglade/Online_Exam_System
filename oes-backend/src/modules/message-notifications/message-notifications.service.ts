import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { maskEmail, maskPhone } from '../../common/security/redaction.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { emailEventLabel } from '../email-templates/index.js';
import {
  isMessageEventType,
  MESSAGE_EVENT_TYPES,
  MESSAGE_EVENTS,
  messageEventLabel,
} from '../sms-templates/index.js';

import { MessageNotificationsPermissions } from './message-notifications.permissions.js';
import {
  type MessageFilters,
  MessageNotificationsRepository,
  type MessageWithFallbackRow,
} from './message-notifications.repository.js';
import {
  CHANNEL_LABELS,
  FALLBACK_STATUSES,
  fallbackStatus,
  MESSAGE_CHANNELS,
  MESSAGE_STATUSES,
  rate,
  SUMMARY_DEFAULT_DAYS,
  SUMMARY_MAX_DAYS,
} from './message-notifications.rules.js';
import type {
  ListNotificationsQuery,
  NotificationDto,
  NotificationSummaryDto,
  StudentHistoryQuery,
  StudentNotificationDto,
  SummaryDto,
  SummaryQuery,
} from './message-notifications.schemas.js';

export interface MessageNotificationsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly timeZone: string;
  readonly manualRetryLimit: number;
  readonly now?: () => Date;
}

const iso = (value: Date | null) => value?.toISOString() ?? null;
const DAY_MS = 86_400_000;

const SENSITIVE_EVENTS = MESSAGE_EVENT_TYPES.filter((code) => MESSAGE_EVENTS[code].sensitive);

const isSensitive = (eventType: string) =>
  !isMessageEventType(eventType) || MESSAGE_EVENTS[eventType].sensitive;

/** Today's date (YYYY-MM-DD) in a time zone. */
function dayIn(timeZone: string, at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * SMS and WhatsApp notification history, dashboard metrics and the manual retry.
 *
 * Phone numbers leave this service masked, always. The placeholder values of a message (which
 * can hold a one-time password) are never returned by any method here.
 */
export class MessageNotificationsService {
  constructor(private readonly deps: MessageNotificationsDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository() {
    return new MessageNotificationsRepository(this.deps.db);
  }

  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  private canRetry(principal: Principal): boolean {
    return principal.permissions.includes(MessageNotificationsPermissions.RETRY);
  }

  /** A failed message can be re-queued unless it is sensitive or out of manual retries. */
  private retryable(row: MessageWithFallbackRow): boolean {
    return (
      row.status === 'FAILED' &&
      !isSensitive(row.event_type) &&
      row.manual_retries < this.deps.manualRetryLimit
    );
  }

  private toSummary(row: MessageWithFallbackRow, canRetry: boolean): NotificationSummaryDto {
    const failed = row.status === 'FAILED' || row.status === 'EXPIRED' || row.status === 'REJECTED';
    return {
      notificationId: row.id,
      reference: row.reference,
      eventType: row.event_type,
      eventLabel: messageEventLabel(row.event_type),
      channel: row.channel,
      recipientPhone: maskPhone(row.recipient_phone),
      templateName: row.template_name,
      templateVersion: row.template_version,
      provider: row.provider,
      providerMessageId: row.provider_message_id,
      status: row.status,
      createdAt: row.created_at.toISOString(),
      sentAt: iso(row.sent_at),
      deliveredAt: iso(row.delivered_at),
      retryCount: row.retry_count + row.manual_retries,
      // While queued for a retry, the last attempt's problem is the latest failure reason.
      failureReason: failed || row.status === 'QUEUED' ? row.failure_reason : null,
      fallback: {
        status: fallbackStatus(row.fallback_state, row.fallback_email_status),
        emailNotificationId: row.fallback_email_notification_id,
        emailReference: row.fallback_email_reference,
        emailStatus: row.fallback_email_status,
        detail: row.fallback_detail,
      },
      allowedActions: canRetry && this.retryable(row) ? ['RETRY'] : [],
    };
  }

  private filters(query: SummaryQuery | ListNotificationsQuery): MessageFilters {
    return {
      q: 'q' in query ? query.q : undefined,
      eventType: query.eventType,
      channel: query.channel,
      status: query.status,
      provider: query.provider,
      recipient: query.recipient,
      from: query.from,
      to: query.to,
    };
  }

  async options(principal: Principal) {
    const organizationId = this.organizationOf(principal);
    const stored = await this.repository().distinctValues(organizationId);
    const codes = [...new Set<string>([...MESSAGE_EVENT_TYPES, ...stored.eventTypes])];
    return {
      eventTypes: codes.map((code) => ({ code, label: messageEventLabel(code) })),
      channels: MESSAGE_CHANNELS.map((code) => ({ code, label: CHANNEL_LABELS[code] })),
      statuses: [...MESSAGE_STATUSES],
      providers: stored.providers.sort(),
      fallbackStatuses: [...FALLBACK_STATUSES],
      timeZone: this.deps.timeZone,
      canRetry: this.canRetry(principal),
    };
  }

  /** Metrics of a date range (the last 30 days when none is given), with the list's filters. */
  async summary(principal: Principal, query: SummaryQuery): Promise<SummaryDto> {
    const organizationId = this.organizationOf(principal);
    const today = dayIn(this.deps.timeZone, this.now());
    const to = query.to ?? (query.from ? addDays(query.from, SUMMARY_DEFAULT_DAYS - 1) : today);
    const from = query.from ?? addDays(to, -(SUMMARY_DEFAULT_DAYS - 1));
    const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
    if (days > SUMMARY_MAX_DAYS) {
      throw AppError.validation([
        {
          field: 'query.to',
          issue: `The date range can cover at most ${String(SUMMARY_MAX_DAYS)} days`,
        },
      ]);
    }
    const result = await this.repository().summary(
      organizationId,
      { ...this.filters(query), from, to },
      this.deps.timeZone,
      { sensitiveEvents: SENSITIVE_EVENTS, manualRetryLimit: this.deps.manualRetryLimit },
    );
    const { totals } = result;
    const attempted = totals.total - totals.pending;
    const byDay = new Map(result.daily.map((row) => [row.day, row]));
    return {
      range: { from, to, timeZone: this.deps.timeZone },
      totals: {
        total: totals.total,
        smsSent: totals.sms_sent,
        whatsappSent: totals.whatsapp_sent,
        delivered: totals.delivered,
        failed: totals.failed,
        pending: totals.pending,
        successRate: rate(totals.delivered, attempted),
        failureRate: rate(totals.failed, attempted),
        needsReview: totals.needs_review,
      },
      byChannel: MESSAGE_CHANNELS.map((channel) => {
        const row = result.byChannel.find((item) => item.channel === channel);
        const counts = row ?? { total: 0, sent: 0, delivered: 0, failed: 0, pending: 0 };
        return {
          channel,
          label: CHANNEL_LABELS[channel],
          total: counts.total,
          sent: counts.sent,
          delivered: counts.delivered,
          failed: counts.failed,
          pending: counts.pending,
          successRate: rate(counts.delivered, counts.total - counts.pending),
        };
      }),
      byStatus: MESSAGE_STATUSES.map((status) => ({
        status,
        count: result.byStatus.find((row) => row.status === status)?.count ?? 0,
      })),
      daily: Array.from({ length: days }, (_, index) => {
        const date = addDays(from, index);
        const row = byDay.get(date);
        return {
          date,
          total: row?.total ?? 0,
          delivered: row?.delivered ?? 0,
          failed: row?.failed ?? 0,
          pending: row?.pending ?? 0,
        };
      }),
    };
  }

  async list(principal: Principal, query: ListNotificationsQuery) {
    const organizationId = this.organizationOf(principal);
    const { rows, total } = await this.repository().list(
      organizationId,
      this.filters(query),
      this.deps.timeZone,
      query.sort,
      toLimitOffset(query),
    );
    const canRetry = this.canRetry(principal);
    return {
      items: rows.map((row) => this.toSummary(row, canRetry)),
      pagination: buildPageMeta(query, total),
    };
  }

  async get(principal: Principal, id: string): Promise<NotificationDto> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const row = await repository.find(organizationId, id);
    if (!row) throw AppError.notFound('notification');
    const [attempts, events] = await Promise.all([
      repository.attempts(row.id),
      repository.events(row.id),
    ]);
    const summary = this.toSummary(row, this.canRetry(principal));
    return {
      ...summary,
      recipientUserId: row.recipient_user_id,
      recipientName: row.recipient_name,
      language: row.language,
      description: row.description,
      sensitive: isSensitive(row.event_type),
      referenceModule: row.reference_module,
      referenceId: row.reference_id,
      queuedAt: row.queued_at.toISOString(),
      readAt: iso(row.read_at),
      failedAt: iso(row.failed_at),
      expiresAt: iso(row.expires_at),
      attemptCount: row.attempts,
      manualRetryCount: row.manual_retries,
      nextAttemptAt: row.status === 'QUEUED' ? row.next_attempt_at.toISOString() : null,
      failure:
        summary.failureReason !== null && row.failure_code
          ? { code: row.failure_code, reason: summary.failureReason }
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

  /**
   * Puts a FAILED message back in the queue for one more send. Refused for sensitive events (a
   * one-time password is gone and useless by now), for any other status, and past the limit.
   */
  async retry(principal: Principal, id: string): Promise<NotificationDto> {
    const organizationId = this.organizationOf(principal);
    const now = this.now();
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new MessageNotificationsRepository(trx);
      const row = await repository.find(organizationId, id);
      if (!row) throw AppError.notFound('notification');
      if (isSensitive(row.event_type)) {
        throw AppError.conflict('Messages of this event cannot be sent again.');
      }
      if (row.status !== 'FAILED') {
        throw AppError.conflict('Only a failed message can be sent again.');
      }
      if (row.manual_retries >= this.deps.manualRetryLimit) {
        throw AppError.conflict('This message has reached the limit of manual retries.');
      }
      const requeued = await repository.requeueManually(
        organizationId,
        id,
        now,
        this.deps.manualRetryLimit,
      );
      // Someone else re-queued it between the read and the update.
      if (!requeued) throw AppError.conflict('This message is already being sent again.');
      await repository.insertEvent({
        notificationId: id,
        from: 'FAILED',
        to: 'QUEUED',
        source: 'ADMIN',
        detail: 'Queued again by an administrator',
        occurredAt: now,
      });
    });
    await this.deps.audit.record({
      action: 'message-notifications.notification.retried',
      outcome: 'success',
      resource: { type: 'message-notification', id },
      tenant: { organizationId },
    });
    return this.get(principal, id);
  }

  /** The signed-in user's own notifications on every channel, newest first. */
  async ownHistory(principal: Principal, query: StudentHistoryQuery) {
    const { rows, total } = await this.repository().listForUser(
      principal.userId,
      { channel: query.channel, from: query.from, to: query.to },
      this.deps.timeZone,
      toLimitOffset(query),
    );
    const items: StudentNotificationDto[] = rows.map((row) => ({
      id: row.id,
      eventType: row.event_type,
      eventLabel:
        row.channel === 'EMAIL'
          ? emailEventLabel(row.event_type)
          : messageEventLabel(row.event_type),
      channel: row.channel,
      recipient: row.channel === 'EMAIL' ? maskEmail(row.recipient) : maskPhone(row.recipient),
      status: row.status as StudentNotificationDto['status'],
      description: row.description,
      sentAt: iso(row.sent_at),
      createdAt: row.created_at.toISOString(),
    }));
    return { items, pagination: buildPageMeta(query, total) };
  }

  ownHistoryOptions() {
    return {
      channels: [
        ...MESSAGE_CHANNELS.map((code) => ({ code, label: CHANNEL_LABELS[code] })),
        { code: 'EMAIL', label: 'Email' },
      ],
      timeZone: this.deps.timeZone,
    };
  }
}
