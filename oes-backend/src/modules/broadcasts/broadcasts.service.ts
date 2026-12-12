import type { Kysely } from 'kysely';

import { AppError, type ErrorDetail } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { maskEmail, maskPhone } from '../../common/security/redaction.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import { BroadcastsPermissions } from './broadcasts.permissions.js';
import {
  type BroadcastListRow,
  BroadcastsRepository,
  type StateCountRow,
} from './broadcasts.repository.js';
import {
  BROADCAST_CHANNELS,
  BROADCAST_LIMITS,
  BROADCAST_STATUSES,
  type BroadcastChannel,
  CHANNEL_LABELS,
  deliveryTotals,
  isEditable,
  MIN_SCHEDULE_LEAD_SECONDS,
  SEND_MODES,
  SKIP_REASON_LABELS,
  type StateCounts,
  TARGET_TYPE_LABELS,
  TARGET_TYPES,
  type Targeting,
  targetingIssues,
} from './broadcasts.rules.js';
import type {
  BroadcastDto,
  BroadcastSummaryDto,
  CreateBroadcastBody,
  FailedDeliveriesQuery,
  FailedDeliveryDto,
  ListBroadcastsQuery,
  PreviewBody,
  PreviewDto,
  StatisticsDto,
  UpdateBroadcastBody,
} from './broadcasts.schemas.js';

export interface BroadcastsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly timeZone: string;
  readonly now?: () => Date;
}

const iso = (value: Date | null) => value?.toISOString() ?? null;

function countsOf(rows: readonly StateCountRow[], broadcastId: string) {
  const counts: Record<BroadcastChannel, Record<string, number>> = {
    EMAIL: {},
    SMS: {},
    IN_APP: {},
  };
  for (const row of rows) {
    if (row.broadcast_id === broadcastId) counts[row.channel][row.delivery] = row.count;
  }
  return counts as Readonly<Record<BroadcastChannel, StateCounts>>;
}

/** A date and time of day in a time zone, as the edit form shows them. */
function localParts(at: Date, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
  };
}

/**
 * Broadcast announcements for Portal Admins.
 *
 * The audience is resolved by the backend from the targeting criteria, both for the preview
 * (counts only) and when the broadcast is processed; a client never supplies students. An
 * immediate broadcast is saved as PROCESSING and a scheduled one as SCHEDULED: the background job
 * does the sending in both cases, so a request never waits for it.
 */
export class BroadcastsService {
  constructor(private readonly deps: BroadcastsDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository() {
    return new BroadcastsRepository(this.deps.db);
  }

  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  private toSummary(
    row: BroadcastListRow,
    counts: Readonly<Record<BroadcastChannel, StateCounts>>,
    canManage: boolean,
  ): BroadcastSummaryDto {
    const { totals } = deliveryTotals(counts);
    return {
      broadcastId: row.id,
      reference: row.reference,
      title: row.title,
      targetType: row.target_type,
      targetTypeLabel: TARGET_TYPE_LABELS[row.target_type],
      channels: BROADCAST_CHANNELS.filter((channel) => row.channels.includes(channel)),
      sendMode: row.send_mode,
      scheduledAt: iso(row.scheduled_at),
      status: row.status,
      totalRecipients: row.total_recipients,
      sentCount: totals.successful,
      deliveredCount: totals.delivered,
      failedCount: totals.failed,
      pendingCount: totals.pending,
      createdAt: row.created_at.toISOString(),
      createdBy: row.created_by_name,
      allowedActions: canManage && isEditable(row.status) ? ['EDIT', 'CANCEL'] : [],
    };
  }

  private canManage(principal: Principal): boolean {
    return principal.permissions.includes(BroadcastsPermissions.MANAGE);
  }

  /** Checks the criteria and that every id belongs to the organization. */
  private async validateTargeting(organizationId: string, targeting: Targeting): Promise<void> {
    const details: ErrorDetail[] = targetingIssues(targeting).map((item) => ({
      field: `body.${item.field}`,
      issue: item.issue,
    }));
    if (details.length === 0) {
      const unknown = await this.repository().unknownTargets(organizationId, targeting);
      for (const [field, ids] of Object.entries(unknown)) {
        if (ids.length > 0) details.push({ field: `body.${field}`, issue: 'Unknown selection' });
      }
    }
    if (details.length > 0) throw AppError.validation(details);
  }

  private async scheduledInstant(date: string, time: string): Promise<Date> {
    const at = await this.repository().localToInstant(date, time, this.deps.timeZone);
    if (at.getTime() < this.now().getTime() + MIN_SCHEDULE_LEAD_SECONDS * 1000) {
      throw AppError.validation(
        [{ field: 'body.scheduledTime', issue: 'Choose a date and time in the future' }],
        `The scheduled time must be in the future (${this.deps.timeZone}).`,
      );
    }
    return at;
  }

  private async audienceTotal(organizationId: string, targeting: Targeting): Promise<number> {
    const { total } = await this.repository().audienceCounts(organizationId, targeting);
    if (total === 0) {
      throw AppError.validation(
        [{ field: 'body.targetType', issue: 'No students match this audience' }],
        'No students match this audience.',
      );
    }
    return total;
  }

  async targetOptions(principal: Principal) {
    const organizationId = this.organizationOf(principal);
    const targets = await this.repository().targetOptions(organizationId);
    return {
      targetTypes: TARGET_TYPES.map((code) => ({ code, label: TARGET_TYPE_LABELS[code] })),
      channels: BROADCAST_CHANNELS.map((code) => ({ code, label: CHANNEL_LABELS[code] })),
      sendModes: [...SEND_MODES],
      statuses: [...BROADCAST_STATUSES],
      ...targets,
      timeZone: this.deps.timeZone,
      limits: { title: BROADCAST_LIMITS.title, message: BROADCAST_LIMITS.message },
    };
  }

  /** Counts for the chosen audience and channels. Never the students themselves. */
  async preview(principal: Principal, body: PreviewBody): Promise<PreviewDto> {
    const organizationId = this.organizationOf(principal);
    await this.validateTargeting(organizationId, body);
    const repository = this.repository();
    const [counts, readiness] = await Promise.all([
      repository.audienceCounts(organizationId, body),
      repository.channelReadiness(organizationId),
    ]);
    const describe = (channel: BroadcastChannel) => {
      if (channel === 'IN_APP') return { eligible: counts.total, issue: null };
      if (channel === 'EMAIL') {
        return {
          eligible: counts.email,
          issue: readiness.email_template
            ? null
            : 'No active email template for "Broadcast announcement". Emails will not be sent.',
        };
      }
      return {
        eligible: counts.sms,
        issue: !readiness.sms_enabled
          ? 'SMS is switched off. Messages will not be sent.'
          : readiness.sms_template
            ? null
            : 'No active SMS template for "Broadcast announcement". Messages will not be sent.',
      };
    };
    return {
      totalEligible: counts.total,
      channels: BROADCAST_CHANNELS.filter((channel) => body.channels.includes(channel)).map(
        (channel) => {
          const { eligible, issue } = describe(channel);
          return {
            channel,
            label: CHANNEL_LABELS[channel],
            eligible,
            ready: issue === null,
            issue,
          };
        },
      ),
      generatedAt: this.now().toISOString(),
    };
  }

  async list(principal: Principal, query: ListBroadcastsQuery) {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const { rows, total } = await repository.list(
      organizationId,
      {
        q: query.q,
        status: query.status === 'ALL' ? undefined : query.status,
        channel: query.channel,
        targetType: query.targetType,
        from: query.from,
        to: query.to,
      },
      this.deps.timeZone,
      query.sort,
      toLimitOffset(query),
    );
    const counts = await repository.stateCounts(rows.map((row) => row.id));
    const canManage = this.canManage(principal);
    return {
      items: rows.map((row) => this.toSummary(row, countsOf(counts, row.id), canManage)),
      pagination: buildPageMeta(query, total),
    };
  }

  async get(principal: Principal, id: string): Promise<BroadcastDto> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const row = await repository.find(organizationId, id);
    if (!row) throw AppError.notFound('broadcast');
    const [counts, targets] = await Promise.all([
      repository.stateCounts([row.id]),
      repository.targetNames(row),
    ]);
    const local = row.scheduled_at ? localParts(row.scheduled_at, this.deps.timeZone) : null;
    return {
      ...this.toSummary(row, countsOf(counts, row.id), this.canManage(principal)),
      message: row.message,
      targets,
      timeZone: this.deps.timeZone,
      scheduledDate: local?.date ?? null,
      scheduledTime: local?.time ?? null,
      startedAt: iso(row.started_at),
      completedAt: iso(row.completed_at),
      cancelledAt: iso(row.cancelled_at),
      cancelledBy: row.cancelled_by_name,
      failureReason: row.failure_reason,
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /**
   * Saves a broadcast for sending now (PROCESSING) or later (SCHEDULED). Everything is validated
   * again here, whatever the preview said. `created` is false when the client request id was
   * used before: the first broadcast is returned and nothing is sent twice.
   */
  async create(
    principal: Principal,
    body: CreateBroadcastBody,
  ): Promise<{ broadcast: BroadcastDto; created: boolean }> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    if (body.clientRequestId) {
      const existing = await repository.findByClientRequest(organizationId, body.clientRequestId);
      if (existing) return { broadcast: await this.get(principal, existing.id), created: false };
    }
    await this.validateTargeting(organizationId, body);
    const scheduledAt =
      body.sendMode === 'SCHEDULED' && body.scheduledDate && body.scheduledTime
        ? await this.scheduledInstant(body.scheduledDate, body.scheduledTime)
        : null;
    const total = await this.audienceTotal(organizationId, body);
    const row = await repository.insert({
      organization_id: organizationId,
      title: body.title,
      message: body.message,
      target_type: body.targetType,
      school_ids: body.schoolIds,
      category_ids: body.categoryIds,
      exam_level_ids: body.examLevelIds,
      channels: body.channels,
      send_mode: body.sendMode,
      scheduled_at: scheduledAt,
      status: body.sendMode === 'SCHEDULED' ? 'SCHEDULED' : 'PROCESSING',
      total_recipients: total,
      client_request_id: body.clientRequestId ?? null,
      created_by: principal.userId,
      updated_by: principal.userId,
    });
    if (!row) {
      // The same request arrived twice at the same moment.
      const existing = body.clientRequestId
        ? await repository.findByClientRequest(organizationId, body.clientRequestId)
        : undefined;
      if (!existing) throw AppError.conflict('The broadcast could not be saved. Try again.');
      return { broadcast: await this.get(principal, existing.id), created: false };
    }
    await this.deps.audit.record({
      action: 'broadcasts.broadcast.created',
      outcome: 'success',
      resource: { type: 'broadcast', id: row.id },
      tenant: { organizationId },
      metadata: {
        reference: row.reference,
        targetType: row.target_type,
        channels: row.channels,
        sendMode: row.send_mode,
        scheduledAt: iso(row.scheduled_at),
        estimatedRecipients: total,
      },
    });
    return { broadcast: await this.get(principal, row.id), created: true };
  }

  async update(principal: Principal, id: string, body: UpdateBroadcastBody): Promise<BroadcastDto> {
    const organizationId = this.organizationOf(principal);
    await this.validateTargeting(organizationId, body);
    const scheduledAt = await this.scheduledInstant(body.scheduledDate, body.scheduledTime);
    const total = await this.audienceTotal(organizationId, body);
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new BroadcastsRepository(trx);
      const row = await repository.find(organizationId, id, true);
      if (!row) throw AppError.notFound('broadcast');
      const changed = isEditable(row.status)
        ? await repository.updateScheduled(id, {
            title: body.title,
            message: body.message,
            target_type: body.targetType,
            school_ids: body.schoolIds,
            category_ids: body.categoryIds,
            exam_level_ids: body.examLevelIds,
            channels: body.channels,
            scheduled_at: scheduledAt,
            total_recipients: total,
            updated_by: principal.userId,
          })
        : false;
      if (!changed) {
        throw AppError.conflict('Only a scheduled broadcast that has not started can be changed.');
      }
    });
    await this.deps.audit.record({
      action: 'broadcasts.broadcast.updated',
      outcome: 'success',
      resource: { type: 'broadcast', id },
      tenant: { organizationId },
      metadata: {
        targetType: body.targetType,
        channels: body.channels,
        scheduledAt: scheduledAt.toISOString(),
      },
    });
    return this.get(principal, id);
  }

  /** Cancels a broadcast that has not started. The job and this race on one conditional update. */
  async cancel(principal: Principal, id: string): Promise<BroadcastDto> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const row = await repository.find(organizationId, id);
    if (!row) throw AppError.notFound('broadcast');
    if (row.status === 'CANCELLED') return this.get(principal, id);
    const cancelled = await repository.cancel(organizationId, id, principal.userId, this.now());
    if (!cancelled) {
      throw AppError.conflict('This broadcast has already started and can no longer be cancelled.');
    }
    await this.deps.audit.record({
      action: 'broadcasts.broadcast.cancelled',
      outcome: 'success',
      resource: { type: 'broadcast', id },
      tenant: { organizationId },
      metadata: { reference: row.reference },
    });
    return this.get(principal, id);
  }

  async statistics(principal: Principal, id: string): Promise<StatisticsDto> {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const row = await repository.find(organizationId, id);
    if (!row) throw AppError.notFound('broadcast');
    const counts = countsOf(await repository.stateCounts([row.id]), row.id);
    const { totals, email, sms, inApp } = deliveryTotals(counts);
    const uses = (channel: BroadcastChannel) => row.channels.includes(channel);
    return {
      broadcastId: row.id,
      status: row.status,
      channels: BROADCAST_CHANNELS.filter(uses),
      totalRecipients: row.total_recipients,
      recipientsResolved: row.recipients_resolved_at !== null,
      totals,
      email: uses('EMAIL') ? email : null,
      sms: uses('SMS') ? sms : null,
      inApp: uses('IN_APP') ? inApp : null,
      generatedAt: this.now().toISOString(),
    };
  }

  /** Deliveries that failed or were never queued, with the reason. Contacts are masked. */
  async failedDeliveries(principal: Principal, id: string, query: FailedDeliveriesQuery) {
    const organizationId = this.organizationOf(principal);
    const repository = this.repository();
    const row = await repository.find(organizationId, id);
    if (!row) throw AppError.notFound('broadcast');
    const { rows, total } = await repository.failedDeliveries(
      row.id,
      query.channel,
      toLimitOffset(query),
    );
    const items: FailedDeliveryDto[] = rows.map((item) => ({
      id: item.id,
      studentName: item.full_name,
      channel: item.channel,
      recipient: item.channel === 'SMS' ? maskPhone(item.mobile) : maskEmail(item.email),
      state: item.delivery === 'SKIPPED' ? 'SKIPPED' : 'FAILED',
      reason:
        item.delivery === 'SKIPPED'
          ? item.skip_reason
            ? SKIP_REASON_LABELS[item.skip_reason]
            : 'Nothing was sent on this channel.'
          : (item.failure_reason ?? 'The notification was not delivered.'),
      notificationStatus: item.notification_status,
      retryCount: item.retry_count,
      emailNotificationId: item.email_notification_id,
      messageNotificationId: item.message_notification_id,
      createdAt: item.created_at.toISOString(),
    }));
    return { items, pagination: buildPageMeta(query, total) };
  }
}
