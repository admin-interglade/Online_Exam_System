import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type {
  CampaignInput,
  CampaignStatus,
  Channel,
  EventType,
  Frequency,
  NotificationStatus,
  ProviderRefType,
  RunStatus,
  StudentStatus,
  TriggerConfig,
  TriggerType,
} from './engagement.rules.js';

/**
 * Data access of the engagement module. Every query is scoped to an organization or a student;
 * no business rules live here. Dates are read as `YYYY-MM-DD` text. Other modules' tables
 * (results, exams, registrations, queue rows) are only read here, never written.
 */

export interface CampaignRow {
  id: string;
  organization_id: string;
  name: string;
  description: string;
  target: { studentStatus: StudentStatus; categoryIds: string[]; schoolIds: string[] };
  trigger_type: TriggerType;
  trigger_config: TriggerConfig;
  channels: Channel[];
  template_event: string;
  in_app: { title: string; message: string } | null;
  cadence_frequency: Frequency;
  cadence_max_messages: number;
  cooldown_hours: number;
  max_messages_per_student_per_period: number;
  attribution_days: number;
  start_date: string;
  end_date: string;
  status: CampaignStatus;
  version: number;
  last_material_cursor: Date | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface CampaignListRow extends CampaignRow {
  perf_sent: number;
  perf_delivered: number;
  perf_opened: number;
  perf_reregistration_completed: number;
}

export interface RunRow {
  id: string;
  organization_id: string;
  campaign_id: string;
  kind: 'SCHEDULED' | 'MANUAL';
  run_at: Date;
  finished_at: Date | null;
  target_count: number;
  queued_count: number;
  skipped_count: number;
  failed_count: number;
  status: RunStatus;
  error: string | null;
}

export interface AudienceStudent {
  user_id: string;
  organization_id: string;
  school_id: string | null;
  category_id: string | null;
  full_name: string;
  /** Contact details are used only to enqueue; they never leave the server. */
  email: string;
  mobile: string;
  last_activity_at: Date | null;
  baseline_at: Date | null;
}

export interface NotificationRow {
  id: string;
  organization_id: string;
  campaign_id: string;
  student_id: string;
  channel: Channel;
  status: NotificationStatus;
  provider_ref_type: ProviderRefType | null;
  provider_ref_id: string | null;
  queued_at: Date;
  subject_key: string;
}

export interface SyncCandidate {
  id: string;
  status: NotificationStatus;
  channel: Channel;
  provider_ref_type: ProviderRefType;
  sent_at: Date | null;
  delivered_at: Date | null;
  opened_at: Date | null;
  email_status: string | null;
  email_sent_at: Date | null;
  email_delivered_at: Date | null;
  email_provider_message_id: string | null;
  message_status: string | null;
  message_sent_at: Date | null;
  message_delivered_at: Date | null;
  message_read_at: Date | null;
  message_provider_message_id: string | null;
  in_app_read_at: Date | null;
}

export interface StudentNotificationRow {
  id: string;
  campaign_id: string;
  channel: Channel;
  status: NotificationStatus;
  queued_at: Date;
  opened_at: Date | null;
  title: string | null;
  message: string | null;
  link: string | null;
  provider_ref_id: string | null;
}

export interface StudentRow {
  user_id: string;
  organization_id: string;
  school_id: string | null;
  category_id: string | null;
  full_name: string;
}

export interface PreferencesRow {
  email: boolean;
  sms: boolean;
  promotional: boolean;
  in_app_engagement: boolean;
}

export interface MaterialRow {
  id: string;
  title: string;
  published_at: Date;
  status: string;
}

export interface MetricsRow {
  day: string;
  campaign_id: string;
  channel: Channel;
  audience: number;
  queued: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  failed: number;
  material_views: number;
  practice_starts: number;
  practice_completions: number;
  reregistration_started: number;
  reregistration_completed: number;
}

const CAMPAIGN_COLUMNS = sql`
  c.id, c.organization_id, c.name, c.description, c.target, c.trigger_type, c.trigger_config,
  c.channels, c.template_event, c.in_app, c.cadence_frequency, c.cadence_max_messages,
  c.cooldown_hours, c.max_messages_per_student_per_period, c.attribution_days,
  c.start_date::text as start_date, c.end_date::text as end_date, c.status, c.version,
  c.last_material_cursor, c.created_by, c.updated_by, c.created_at, c.updated_at
`;

/** A message that counts: not failed and not cancelled. */
const COUNTED = sql`status not in ('FAILED', 'CANCELLED')`;

const json = (value: unknown) => JSON.stringify(value);

export class EngagementRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- campaigns -----------------------------------------------------------------------------------

  async insertCampaign(
    organizationId: string,
    input: CampaignInput,
    userId: string,
  ): Promise<CampaignRow> {
    const result = await sql<CampaignRow>`
      insert into engagement_campaigns as c
        (organization_id, name, description, target, trigger_type, trigger_config, channels,
         template_event, in_app, cadence_frequency, cadence_max_messages, cooldown_hours,
         max_messages_per_student_per_period, attribution_days, start_date, end_date, status,
         created_by, updated_by)
      values
        (${organizationId}, ${input.name}, ${input.description}, ${json(input.target)}::jsonb,
         ${input.triggerType}, ${json(input.triggerConfig)}::jsonb, ${input.channels}::text[],
         ${input.templateEvent}, ${input.inApp ? json(input.inApp) : null}::jsonb,
         ${input.cadence.frequency}, ${input.cadence.maxMessagesPerPeriod}, ${input.cooldownHours},
         ${input.maxMessagesPerStudentPerPeriod}, ${input.attributionDays}, ${input.startDate}::date,
         ${input.endDate}::date, 'DRAFT', ${userId}, ${userId})
      returning ${CAMPAIGN_COLUMNS}
    `.execute(this.db);
    return result.rows[0] as CampaignRow;
  }

  /** Replaces the editable fields when `version` still matches; undefined when it does not. */
  async updateCampaign(
    organizationId: string,
    id: string,
    version: number,
    input: CampaignInput,
    userId: string,
  ): Promise<CampaignRow | undefined> {
    const result = await sql<CampaignRow>`
      update engagement_campaigns as c set
        name = ${input.name}, description = ${input.description},
        target = ${json(input.target)}::jsonb, trigger_type = ${input.triggerType},
        trigger_config = ${json(input.triggerConfig)}::jsonb, channels = ${input.channels}::text[],
        template_event = ${input.templateEvent},
        in_app = ${input.inApp ? json(input.inApp) : null}::jsonb,
        cadence_frequency = ${input.cadence.frequency},
        cadence_max_messages = ${input.cadence.maxMessagesPerPeriod},
        cooldown_hours = ${input.cooldownHours},
        max_messages_per_student_per_period = ${input.maxMessagesPerStudentPerPeriod},
        attribution_days = ${input.attributionDays}, start_date = ${input.startDate}::date,
        end_date = ${input.endDate}::date, version = c.version + 1, updated_by = ${userId},
        updated_at = now()
      where c.id = ${id} and c.organization_id = ${organizationId} and c.version = ${version}
      returning ${CAMPAIGN_COLUMNS}
    `.execute(this.db);
    return result.rows[0];
  }

  async setStatus(
    id: string,
    status: CampaignStatus,
    userId: string | null,
  ): Promise<CampaignRow | undefined> {
    const result = await sql<CampaignRow>`
      update engagement_campaigns as c
      set status = ${status}, version = c.version + 1, updated_by = ${userId}, updated_at = now()
      where c.id = ${id}
      returning ${CAMPAIGN_COLUMNS}
    `.execute(this.db);
    return result.rows[0];
  }

  async findCampaign(
    organizationId: string,
    id: string,
    lock = false,
  ): Promise<CampaignRow | undefined> {
    const result = await sql<CampaignRow>`
      select ${CAMPAIGN_COLUMNS} from engagement_campaigns c
      where c.id = ${id} and c.organization_id = ${organizationId}
      ${lock ? sql`for update` : sql``}
    `.execute(this.db);
    return result.rows[0];
  }

  async nameTaken(organizationId: string, name: string, exceptId?: string): Promise<boolean> {
    const result = await sql<{ found: number }>`
      select 1 as found from engagement_campaigns
      where organization_id = ${organizationId} and lower(name) = lower(${name})
        ${exceptId ? sql`and id <> ${exceptId}` : sql``}
      limit 1
    `.execute(this.db);
    return result.rows.length > 0;
  }

  async listCampaigns(
    organizationId: string,
    filter: {
      status?: CampaignStatus | undefined;
      triggerType?: TriggerType | undefined;
      q?: string | undefined;
    },
    page: { limit: number; offset: number },
  ): Promise<{ rows: CampaignListRow[]; total: number }> {
    const conditions = [sql`c.organization_id = ${organizationId}`];
    if (filter.status) conditions.push(sql`c.status = ${filter.status}`);
    if (filter.triggerType) conditions.push(sql`c.trigger_type = ${filter.triggerType}`);
    if (filter.q) conditions.push(sql`position(lower(${filter.q}) in lower(c.name)) > 0`);
    const where = sql.join(conditions, sql` and `);
    const [rows, count] = await Promise.all([
      sql<CampaignListRow>`
        select ${CAMPAIGN_COLUMNS},
          coalesce(p.sent, 0)::int as perf_sent, coalesce(p.delivered, 0)::int as perf_delivered,
          coalesce(p.opened, 0)::int as perf_opened,
          coalesce(p.completed, 0)::int as perf_reregistration_completed
        from engagement_campaigns c
        left join (
          select campaign_id, sum(sent) as sent, sum(delivered) as delivered,
                 sum(opened) as opened, sum(reregistration_completed) as completed
          from engagement_metrics_daily where organization_id = ${organizationId}
          group by campaign_id) p on p.campaign_id = c.id
        where ${where}
        order by c.created_at desc, c.id
        limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: number }>`
        select count(*)::int as total from engagement_campaigns c where ${where}
      `.execute(this.db),
    ]);
    return { rows: rows.rows, total: count.rows[0]?.total ?? 0 };
  }

  async performance(organizationId: string, campaignId: string) {
    const result = await sql<{
      sent: number;
      delivered: number;
      opened: number;
      completed: number;
    }>`
      select coalesce(sum(sent), 0)::int as sent, coalesce(sum(delivered), 0)::int as delivered,
             coalesce(sum(opened), 0)::int as opened,
             coalesce(sum(reregistration_completed), 0)::int as completed
      from engagement_metrics_daily
      where organization_id = ${organizationId} and campaign_id = ${campaignId}
    `.execute(this.db);
    return result.rows[0] ?? { sent: 0, delivered: 0, opened: 0, completed: 0 };
  }

  /** Active campaigns of every organization (the sweep). */
  async activeCampaigns(): Promise<CampaignRow[]> {
    const result = await sql<CampaignRow>`
      select ${CAMPAIGN_COLUMNS} from engagement_campaigns c
      where c.status = 'ACTIVE' order by c.organization_id, c.created_at, c.id
    `.execute(this.db);
    return result.rows;
  }

  /** Paused and ended campaigns that still have messages waiting in the queue. */
  async inactiveCampaignsWithQueued(): Promise<CampaignRow[]> {
    const result = await sql<CampaignRow>`
      select ${CAMPAIGN_COLUMNS} from engagement_campaigns c
      where c.status in ('PAUSED', 'ENDED')
        and exists (select 1 from engagement_notifications n
                    where n.campaign_id = c.id and n.status = 'QUEUED')
      order by c.id
    `.execute(this.db);
    return result.rows;
  }

  async activeUpcomingCampaigns(organizationId: string): Promise<CampaignRow[]> {
    const result = await sql<CampaignRow>`
      select ${CAMPAIGN_COLUMNS} from engagement_campaigns c
      where c.organization_id = ${organizationId} and c.status = 'ACTIVE'
        and c.trigger_type = 'UPCOMING_REATTEMPT'
      order by c.start_date, c.name
    `.execute(this.db);
    return result.rows;
  }

  async advanceMaterialCursor(id: string, cursor: Date): Promise<void> {
    await sql`
      update engagement_campaigns set last_material_cursor = ${cursor}
      where id = ${id} and (last_material_cursor is null or last_material_cursor < ${cursor})
    `.execute(this.db);
  }

  // --- runs ------------------------------------------------------------------------------------------

  /** Starts a run; undefined when the campaign already has one RUNNING. */
  async startRun(
    organizationId: string,
    campaignId: string,
    kind: 'SCHEDULED' | 'MANUAL',
    now: Date,
  ): Promise<RunRow | undefined> {
    const result = await sql<RunRow>`
      insert into engagement_campaign_runs (organization_id, campaign_id, kind, run_at)
      values (${organizationId}, ${campaignId}, ${kind}, ${now})
      on conflict (campaign_id) where status = 'RUNNING' do nothing
      returning *
    `.execute(this.db);
    return result.rows[0];
  }

  async finishRun(
    id: string,
    values: {
      status: RunStatus;
      targetCount: number;
      queuedCount: number;
      skippedCount: number;
      failedCount: number;
      error: string | null;
      at: Date;
    },
  ): Promise<void> {
    await sql`
      update engagement_campaign_runs set
        status = ${values.status}, finished_at = ${values.at}, target_count = ${values.targetCount},
        queued_count = ${values.queuedCount}, skipped_count = ${values.skippedCount},
        failed_count = ${values.failedCount}, error = ${values.error}
      where id = ${id}
    `.execute(this.db);
  }

  /** A run that never finished (the process died) is closed as FAILED. */
  async failStaleRuns(olderThan: Date, at: Date): Promise<number> {
    const result = await sql`
      update engagement_campaign_runs
      set status = 'FAILED', finished_at = ${at}, error = 'The run did not finish.'
      where status = 'RUNNING' and run_at < ${olderThan}
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }

  async recentRuns(campaignId: string, limit: number): Promise<RunRow[]> {
    const result = await sql<RunRow>`
      select * from engagement_campaign_runs where campaign_id = ${campaignId}
      order by run_at desc, id limit ${limit}
    `.execute(this.db);
    return result.rows;
  }

  // --- audience --------------------------------------------------------------------------------------

  /**
   * Students of the campaign's organization who have a published, not-disqualified Level 1 result
   * that is NOT_QUALIFIED and have not qualified for Level 1 since (the improvement plan's source
   * rule and the stored qualification), active, matching the campaign's category and school
   * filters. Read in batches by user id.
   */
  async audience(
    campaign: Pick<CampaignRow, 'organization_id' | 'target'>,
    options: {
      afterUserId?: string | undefined;
      limit: number;
      studentId?: string | undefined;
      inactiveSince?: Date | undefined;
    },
  ): Promise<AudienceStudent[]> {
    const conditions = [
      sql`sp.organization_id = ${campaign.organization_id}`,
      sql`u.status = 'ACTIVE'`,
      sql`sp.deactivated_at is null`,
      sql`sp.merged_into_user_id is null`,
      sql`nq.baseline_at is not null`,
      sql`not exists (
        select 1
        from exam_evaluations qev
        join results qr on qr.attempt_id = qev.attempt_id and qr.status = 'PUBLISHED'
        join exams qe on qe.id = qev.exam_id
        join exam_levels ql on ql.id = qe.exam_level_id
        where qev.student_id = sp.user_id and ql.sequence = 1
          and qev.is_active and qev.status = 'COMPLETED'
          and qev.qualification_status = 'QUALIFIED')`,
    ];
    if (options.afterUserId) conditions.push(sql`sp.user_id > ${options.afterUserId}`);
    if (options.studentId) conditions.push(sql`sp.user_id = ${options.studentId}`);
    if (campaign.target.categoryIds.length > 0) {
      conditions.push(sql`sp.category_id = any(${campaign.target.categoryIds}::uuid[])`);
    }
    if (campaign.target.schoolIds.length > 0) {
      conditions.push(sql`sp.school_id = any(${campaign.target.schoolIds}::uuid[])`);
    }
    if (options.inactiveSince) {
      conditions.push(
        sql`coalesce(a.last_activity_at, nq.baseline_at) <= ${options.inactiveSince}`,
      );
    }
    const result = await sql<AudienceStudent>`
      select sp.user_id, sp.organization_id, sp.school_id, sp.category_id, sp.full_name,
             u.email, u.mobile, a.last_activity_at, nq.baseline_at
      from student_profiles sp
      join users u on u.id = sp.user_id
      cross join lateral (
        select max(r.published_at) as baseline_at
        from exam_evaluations ev
        join results r on r.attempt_id = ev.attempt_id and r.status = 'PUBLISHED'
          and r.outcome <> 'DISQUALIFIED'
        join exams e on e.id = ev.exam_id
        join exam_levels l on l.id = e.exam_level_id
        where ev.student_id = sp.user_id and l.sequence = 1
          and ev.is_active and ev.status = 'COMPLETED'
          and ev.qualification_status = 'NOT_QUALIFIED') nq
      left join lateral (
        select max(s.activity_at) as last_activity_at
        from engagement_student_activity s where s.student_id = sp.user_id) a on true
      where ${sql.join(conditions, sql` and `)}
      order by sp.user_id
      limit ${options.limit}
    `.execute(this.db);
    return result.rows;
  }

  async findStudent(userId: string): Promise<StudentRow | undefined> {
    const result = await sql<StudentRow>`
      select user_id, organization_id, school_id, category_id, full_name
      from student_profiles where user_id = ${userId}
    `.execute(this.db);
    return result.rows[0];
  }

  // --- materials -------------------------------------------------------------------------------------

  /** Published materials of the organization published after `since`, oldest first. */
  async publishedMaterialsSince(
    organizationId: string,
    since: Date,
    limit: number,
  ): Promise<MaterialRow[]> {
    const result = await sql<MaterialRow>`
      select id, title, published_at, status from study_materials
      where organization_id = ${organizationId} and status = 'PUBLISHED'
        and archived_at is null and published_at is not null and published_at > ${since}
      order by published_at, id
      limit ${limit}
    `.execute(this.db);
    return result.rows;
  }

  async findMaterial(organizationId: string, id: string): Promise<MaterialRow | undefined> {
    const result = await sql<MaterialRow>`
      select id, title, published_at, status from study_materials
      where id = ${id} and organization_id = ${organizationId}
    `.execute(this.db);
    return result.rows[0];
  }

  // --- notifications ---------------------------------------------------------------------------------

  /** The latest message of the campaign to the student that was not failed or cancelled. */
  async lastMessageAt(campaignId: string, studentId: string): Promise<Date | null> {
    const result = await sql<{ at: Date | null }>`
      select max(queued_at) as at from engagement_notifications
      where campaign_id = ${campaignId} and student_id = ${studentId} and ${COUNTED}
    `.execute(this.db);
    return result.rows[0]?.at ?? null;
  }

  /** Messages (one per message key, whatever the channels) of the student since `since`. */
  async countMessages(studentId: string, since: Date, campaignId?: string): Promise<number> {
    const result = await sql<{ total: number }>`
      select count(distinct message_key)::int as total from engagement_notifications
      where student_id = ${studentId} and queued_at >= ${since} and ${COUNTED}
        ${campaignId ? sql`and campaign_id = ${campaignId}` : sql``}
    `.execute(this.db);
    return result.rows[0]?.total ?? 0;
  }

  async subjectKeys(campaignId: string, studentId: string): Promise<string[]> {
    const result = await sql<{ subject_key: string }>`
      select distinct subject_key from engagement_notifications
      where campaign_id = ${campaignId} and student_id = ${studentId}
        and status <> 'CANCELLED'
      limit 500
    `.execute(this.db);
    return result.rows.map((row) => row.subject_key);
  }

  /** The notification of this key, when it exists (a repeated sweep is harmless). */
  async insertNotification(values: {
    organizationId: string;
    campaignId: string;
    runId: string | null;
    studentId: string;
    channel: Channel;
    templateEvent: string;
    subjectKey: string;
    messageKey: string;
    materialId: string | null;
    examId: string | null;
    idempotencyKey: string;
    now: Date;
  }): Promise<string | null> {
    const result = await sql<{ id: string }>`
      insert into engagement_notifications
        (organization_id, campaign_id, run_id, student_id, channel, template_event, subject_key,
         message_key, material_id, exam_id, idempotency_key, queued_at)
      values
        (${values.organizationId}, ${values.campaignId}, ${values.runId}, ${values.studentId},
         ${values.channel}, ${values.templateEvent}, ${values.subjectKey}, ${values.messageKey},
         ${values.materialId}, ${values.examId}, ${values.idempotencyKey}, ${values.now})
      on conflict (idempotency_key) do nothing
      returning id
    `.execute(this.db);
    return result.rows[0]?.id ?? null;
  }

  async attachProvider(
    id: string,
    type: ProviderRefType,
    refId: string,
    sent: Date | null,
  ): Promise<void> {
    await sql`
      update engagement_notifications set
        provider_ref_type = ${type}, provider_ref_id = ${refId},
        ${
          sent
            ? sql`status = 'SENT', sent_at = ${sent}, delivered_at = ${sent}, status_synced_at = ${sent},`
            : sql``
        }
        updated_at = now()
      where id = ${id}
    `.execute(this.db);
  }

  async deleteNotification(id: string): Promise<void> {
    await sql`delete from engagement_notifications where id = ${id}`.execute(this.db);
  }

  /** QUEUED notifications of a campaign, for the eligibility re-check, in id order. */
  async queuedNotifications(
    campaignId: string,
    afterId: string | null,
    limit: number,
  ): Promise<NotificationRow[]> {
    const result = await sql<NotificationRow>`
      select id, organization_id, campaign_id, student_id, channel, status, provider_ref_type,
             provider_ref_id, queued_at, subject_key
      from engagement_notifications
      where campaign_id = ${campaignId} and status = 'QUEUED'
        ${afterId ? sql`and id > ${afterId}` : sql``}
      order by id limit ${limit}
    `.execute(this.db);
    return result.rows;
  }

  async cancelNotification(id: string, reason: string, at: Date): Promise<void> {
    await sql`
      update engagement_notifications
      set status = 'CANCELLED', failure_reason = ${reason}, status_synced_at = ${at}, updated_at = now()
      where id = ${id} and status = 'QUEUED'
    `.execute(this.db);
  }

  async syncCandidates(since: Date, limit: number): Promise<SyncCandidate[]> {
    const result = await sql<SyncCandidate>`
      select en.id, en.status, en.channel, en.provider_ref_type, en.sent_at, en.delivered_at,
             en.opened_at,
             e.status as email_status, e.sent_at as email_sent_at,
             e.delivered_at as email_delivered_at,
             e.provider_message_id as email_provider_message_id,
             m.status as message_status, m.sent_at as message_sent_at,
             m.delivered_at as message_delivered_at, m.read_at as message_read_at,
             m.provider_message_id as message_provider_message_id,
             n.read_at as in_app_read_at
      from engagement_notifications en
      left join email_notifications e on en.provider_ref_type = 'EMAIL' and e.id = en.provider_ref_id
      left join message_notifications m
        on en.provider_ref_type = 'MESSAGE' and m.id = en.provider_ref_id
      left join notifications n on en.provider_ref_type = 'IN_APP' and n.id = en.provider_ref_id
      where en.status in ('QUEUED', 'PROCESSING', 'SENT', 'DELIVERED', 'OPENED')
        and en.provider_ref_type is not null and en.queued_at > ${since}
      order by en.status_synced_at asc nulls first, en.id
      limit ${limit}
    `.execute(this.db);
    return result.rows;
  }

  async applySync(
    id: string,
    values: {
      status: NotificationStatus;
      sentAt: Date | null;
      deliveredAt: Date | null;
      openedAt: Date | null;
      failureReason: string | null;
      providerMessageId: string | null;
      at: Date;
    },
  ): Promise<void> {
    await sql`
      update engagement_notifications set
        status = ${values.status},
        sent_at = coalesce(sent_at, ${values.sentAt}),
        delivered_at = coalesce(delivered_at, ${values.deliveredAt}),
        opened_at = coalesce(opened_at, ${values.openedAt}),
        failure_reason = ${values.failureReason},
        provider_message_id = coalesce(${values.providerMessageId}, provider_message_id),
        status_synced_at = ${values.at}, updated_at = now()
      where id = ${id}
    `.execute(this.db);
  }

  async touchSynced(ids: readonly string[], at: Date): Promise<void> {
    if (ids.length === 0) return;
    await sql`
      update engagement_notifications set status_synced_at = ${at}
      where id = any(${[...ids]}::uuid[])
    `.execute(this.db);
  }

  // --- student view ------------------------------------------------------------------------------------

  async studentNotifications(
    studentId: string,
    options: { unreadOnly: boolean; limit: number; offset: number },
  ): Promise<{ rows: StudentNotificationRow[]; total: number; unread: number }> {
    const unread = sql`en.opened_at is null and en.status not in ('OPENED', 'CLICKED')`;
    const where = sql`en.student_id = ${studentId} and en.channel = 'IN_APP'
      and en.status not in ('CANCELLED', 'FAILED')
      ${options.unreadOnly ? sql`and ${unread}` : sql``}`;
    const [rows, count, unreadCount] = await Promise.all([
      sql<StudentNotificationRow>`
        select en.id, en.campaign_id, en.channel, en.status, en.queued_at, en.opened_at,
               en.provider_ref_id,
               coalesce(n.title, c.in_app ->> 'title') as title,
               coalesce(n.message, c.in_app ->> 'message') as message,
               n.link
        from engagement_notifications en
        left join notifications n on n.id = en.provider_ref_id and en.provider_ref_type = 'IN_APP'
        left join engagement_campaigns c on c.id = en.campaign_id
        where ${where}
        order by en.queued_at desc, en.id
        limit ${options.limit} offset ${options.offset}
      `.execute(this.db),
      sql<{ total: number }>`
        select count(*)::int as total from engagement_notifications en where ${where}
      `.execute(this.db),
      sql<{ total: number }>`
        select count(*)::int as total from engagement_notifications en
        where en.student_id = ${studentId} and en.channel = 'IN_APP'
          and en.status not in ('CANCELLED', 'FAILED') and ${unread}
      `.execute(this.db),
    ]);
    return {
      rows: rows.rows,
      total: count.rows[0]?.total ?? 0,
      unread: unreadCount.rows[0]?.total ?? 0,
    };
  }

  /** The student's own in-app engagement notification (another student's id finds nothing). */
  async ownNotification(
    studentId: string,
    id: string,
  ): Promise<(StudentNotificationRow & { organization_id: string }) | undefined> {
    const result = await sql<StudentNotificationRow & { organization_id: string }>`
      select en.id, en.organization_id, en.campaign_id, en.channel, en.status, en.queued_at,
             en.opened_at, en.provider_ref_id, n.title, n.message, n.link
      from engagement_notifications en
      left join notifications n on n.id = en.provider_ref_id and en.provider_ref_type = 'IN_APP'
      where en.id = ${id} and en.student_id = ${studentId} and en.channel = 'IN_APP'
        and en.status <> 'CANCELLED'
    `.execute(this.db);
    return result.rows[0];
  }

  async markOpened(id: string, providerRefId: string | null, studentId: string, at: Date) {
    await sql`
      update engagement_notifications set
        status = case when status in ('QUEUED', 'PROCESSING', 'SENT', 'DELIVERED') then 'OPENED'
                      else status end,
        opened_at = coalesce(opened_at, ${at}), updated_at = now()
      where id = ${id}
    `.execute(this.db);
    if (providerRefId) {
      await sql`
        update notifications set read_at = coalesce(read_at, ${at})
        where id = ${providerRefId} and user_id = ${studentId}
      `.execute(this.db);
    }
  }

  /** Whether the student received this notification (any channel) of the campaign. */
  async receivedNotification(
    studentId: string,
    notificationId: string,
  ): Promise<
    { campaign_id: string; material_id: string | null; exam_id: string | null } | undefined
  > {
    const result = await sql<{
      campaign_id: string;
      material_id: string | null;
      exam_id: string | null;
    }>`
      select campaign_id, material_id, exam_id from engagement_notifications
      where id = ${notificationId} and student_id = ${studentId}
        and status not in ('CANCELLED', 'FAILED', 'QUEUED')
    `.execute(this.db);
    return result.rows[0];
  }

  /** Whether the student received any message of the campaign about this material. */
  async receivedMaterial(studentId: string, materialId: string): Promise<boolean> {
    const result = await sql<{ found: number }>`
      select 1 as found from engagement_notifications
      where student_id = ${studentId} and material_id = ${materialId}
        and status not in ('CANCELLED', 'FAILED', 'QUEUED')
      limit 1
    `.execute(this.db);
    return result.rows.length > 0;
  }

  async receivedCampaign(studentId: string, campaignId: string): Promise<boolean> {
    const result = await sql<{ found: number }>`
      select 1 as found from engagement_notifications
      where student_id = ${studentId} and campaign_id = ${campaignId}
        and status not in ('CANCELLED', 'FAILED', 'QUEUED')
      limit 1
    `.execute(this.db);
    return result.rows.length > 0;
  }

  async insertEvent(values: {
    organizationId: string;
    studentId: string;
    campaignId: string | null;
    notificationId: string | null;
    eventType: EventType;
    materialId: string | null;
    practiceTestId: string | null;
    examId: string | null;
    source: 'CLIENT' | 'SERVER';
    metadata: Record<string, string>;
    subjectKey: string;
    at: Date;
  }): Promise<boolean> {
    const bucket = new Date(Math.floor(values.at.getTime() / 60_000) * 60_000);
    const result = await sql`
      insert into engagement_events
        (organization_id, student_id, campaign_id, notification_id, event_type, material_id,
         practice_test_id, exam_id, source, metadata, subject_key, minute_bucket, created_at)
      values
        (${values.organizationId}, ${values.studentId}, ${values.campaignId},
         ${values.notificationId}, ${values.eventType}, ${values.materialId},
         ${values.practiceTestId}, ${values.examId}, ${values.source},
         ${json(values.metadata)}::jsonb, ${values.subjectKey}, ${bucket}, ${values.at})
      on conflict (student_id, event_type, subject_key, minute_bucket) do nothing
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  // --- preferences -------------------------------------------------------------------------------------

  async preferences(userId: string): Promise<PreferencesRow | undefined> {
    const result = await sql<PreferencesRow>`
      select email, sms, promotional, in_app_engagement from notification_preferences
      where user_id = ${userId}
    `.execute(this.db);
    return result.rows[0];
  }

  async savePreferences(
    userId: string,
    organizationId: string,
    values: { email: boolean; sms: boolean; promotional: boolean; inApp: boolean },
  ): Promise<void> {
    await sql`
      insert into notification_preferences
        (user_id, organization_id, email, sms, promotional, in_app_engagement)
      values (${userId}, ${organizationId}, ${values.email}, ${values.sms}, ${values.promotional},
              ${values.inApp})
      on conflict (user_id) do update set
        email = excluded.email, sms = excluded.sms, promotional = excluded.promotional,
        in_app_engagement = excluded.in_app_engagement, updated_at = now()
    `.execute(this.db);
  }

  // --- metrics -----------------------------------------------------------------------------------------

  /**
   * Recomputes the daily summary of the notifications queued from `fromInstant` to `toInstant`
   * (idempotent upsert). A day is the organization time zone's day the message was queued; the
   * conversion counts are students who acted within the campaign's attribution window after a
   * message of that day was sent, each student once per campaign, channel and day.
   */
  async refreshMetrics(
    organizationId: string,
    fromInstant: Date,
    toInstant: Date,
    timeZone: string,
  ): Promise<number> {
    const result = await sql`
      with n as (
        select en.id, en.campaign_id, en.channel, en.student_id, en.status, en.sent_at,
               en.delivered_at, en.opened_at, en.clicked_at, en.material_id,
               (en.queued_at at time zone ${timeZone})::date as day, c.attribution_days
        from engagement_notifications en
        join engagement_campaigns c on c.id = en.campaign_id
        where en.organization_id = ${organizationId}
          and en.queued_at >= ${fromInstant} and en.queued_at < ${toInstant}
          and en.status <> 'CANCELLED'
      ), flags as (
        select n.*,
          n.sent_at is not null and exists (
            select 1 from study_material_access_logs l
            where l.student_id = n.student_id and l.created_at >= n.sent_at
              and l.created_at < n.sent_at + make_interval(days => n.attribution_days)
              and (n.material_id is null or l.material_id = n.material_id)) as viewed,
          n.sent_at is not null and exists (
            select 1 from practice_attempts p
            where p.student_id = n.student_id and p.started_at >= n.sent_at
              and p.started_at < n.sent_at + make_interval(days => n.attribution_days)) as practised,
          n.sent_at is not null and exists (
            select 1 from practice_attempts p
            where p.student_id = n.student_id and p.status = 'COMPLETED'
              and p.completed_at >= n.sent_at
              and p.completed_at < n.sent_at + make_interval(days => n.attribution_days)) as practice_done,
          n.sent_at is not null and exists (
            select 1 from exam_registrations r
            where r.student_id = n.student_id and r.registration_type = 'REATTEMPT'
              and r.status <> 'CANCELLED' and r.created_at >= n.sent_at
              and r.created_at < n.sent_at + make_interval(days => n.attribution_days)) as rereg_started,
          n.sent_at is not null and exists (
            select 1 from exam_registrations r
            where r.student_id = n.student_id and r.registration_type = 'REATTEMPT'
              and r.status = 'CONFIRMED' and r.created_at >= n.sent_at
              and r.created_at < n.sent_at + make_interval(days => n.attribution_days)) as rereg_done
        from n
      )
      insert into engagement_metrics_daily
        (organization_id, day, campaign_id, channel, audience, queued, sent, delivered, opened,
         clicked, failed, material_views, practice_starts, practice_completions,
         reregistration_started, reregistration_completed, refreshed_at)
      select ${organizationId}::uuid, day, campaign_id, channel,
        count(distinct student_id)::int,
        count(*)::int,
        (count(*) filter (where sent_at is not null))::int,
        (count(*) filter (where delivered_at is not null))::int,
        (count(*) filter (where opened_at is not null))::int,
        (count(*) filter (where clicked_at is not null))::int,
        (count(*) filter (where status = 'FAILED'))::int,
        (count(distinct student_id) filter (where viewed))::int,
        (count(distinct student_id) filter (where practised))::int,
        (count(distinct student_id) filter (where practice_done))::int,
        (count(distinct student_id) filter (where rereg_started))::int,
        (count(distinct student_id) filter (where rereg_done))::int,
        now()
      from flags
      group by day, campaign_id, channel
      on conflict (organization_id, day, campaign_id, channel) do update set
        audience = excluded.audience, queued = excluded.queued, sent = excluded.sent,
        delivered = excluded.delivered, opened = excluded.opened, clicked = excluded.clicked,
        failed = excluded.failed, material_views = excluded.material_views,
        practice_starts = excluded.practice_starts,
        practice_completions = excluded.practice_completions,
        reregistration_started = excluded.reregistration_started,
        reregistration_completed = excluded.reregistration_completed,
        refreshed_at = excluded.refreshed_at
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }

  /** Days in a range with no notifications any more are zeroed so stale rows cannot linger. */
  async clearEmptyMetricsDays(
    organizationId: string,
    fromDay: string,
    toDay: string,
    fromInstant: Date,
    toInstant: Date,
    timeZone: string,
  ): Promise<void> {
    await sql`
      delete from engagement_metrics_daily d
      where d.organization_id = ${organizationId} and d.day between ${fromDay}::date and ${toDay}::date
        and not exists (
          select 1 from engagement_notifications en
          where en.campaign_id = d.campaign_id and en.channel = d.channel
            and en.queued_at >= ${fromInstant} and en.queued_at < ${toInstant}
            and en.status <> 'CANCELLED'
            and (en.queued_at at time zone ${timeZone})::date = d.day)
    `.execute(this.db);
  }

  async metrics(
    organizationId: string,
    filter: {
      from: string;
      to: string;
      campaignId?: string | undefined;
      channel?: Channel | undefined;
    },
  ): Promise<MetricsRow[]> {
    const result = await sql<MetricsRow>`
      select day::text as day, campaign_id, channel, audience, queued, sent, delivered, opened,
             clicked, failed, material_views, practice_starts, practice_completions,
             reregistration_started, reregistration_completed
      from engagement_metrics_daily
      where organization_id = ${organizationId}
        and day between ${filter.from}::date and ${filter.to}::date
        ${filter.campaignId ? sql`and campaign_id = ${filter.campaignId}` : sql``}
        ${filter.channel ? sql`and channel = ${filter.channel}` : sql``}
      order by day, campaign_id, channel
    `.execute(this.db);
    return result.rows;
  }

  async campaignNames(organizationId: string, ids: readonly string[]) {
    if (ids.length === 0) return new Map<string, string>();
    const result = await sql<{ id: string; name: string }>`
      select id, name from engagement_campaigns
      where organization_id = ${organizationId} and id = any(${[...ids]}::uuid[])
    `.execute(this.db);
    return new Map(result.rows.map((row) => [row.id, row.name]));
  }

  async maxAttributionDays(organizationId: string): Promise<number> {
    const result = await sql<{ days: number | null }>`
      select max(attribution_days)::int as days from engagement_campaigns
      where organization_id = ${organizationId} and status <> 'DRAFT'
    `.execute(this.db);
    return result.rows[0]?.days ?? 14;
  }

  /**
   * Records, from the sources of truth, the actions a campaign led to: a re-attempt registration
   * started or confirmed, a practice test completed, each within the attribution window after a
   * message of the campaign was sent. Never reported by a client; safe to run again (the unique
   * (student, type, subject, minute) key makes a repeat a no-op).
   */
  async recordServerEvents(organizationId: string, since: Date): Promise<void> {
    for (const [type, status] of [
      ['REREGISTRATION_STARTED', sql`r.status <> 'CANCELLED'`],
      ['REREGISTRATION_COMPLETED', sql`r.status = 'CONFIRMED'`],
    ] as const) {
      await sql`
        insert into engagement_events
          (organization_id, student_id, campaign_id, notification_id, event_type, exam_id, source,
           subject_key, minute_bucket, created_at)
        select distinct on (r.id) r.organization_id, r.student_id, en.campaign_id, en.id, ${type}::text,
               r.exam_id, 'SERVER', 'registration:' || r.id::text,
               date_trunc('minute', r.created_at), r.created_at
        from exam_registrations r
        join engagement_notifications en
          on en.student_id = r.student_id and en.sent_at is not null and r.created_at >= en.sent_at
        join engagement_campaigns c on c.id = en.campaign_id
          and r.created_at < en.sent_at + make_interval(days => c.attribution_days)
        where r.organization_id = ${organizationId} and r.registration_type = 'REATTEMPT'
          and ${status} and r.created_at >= ${since}
        order by r.id, en.sent_at desc
        on conflict do nothing
      `.execute(this.db);
    }
    await sql`
      insert into engagement_events
        (organization_id, student_id, campaign_id, notification_id, event_type, practice_test_id,
         source, subject_key, minute_bucket, created_at)
      select distinct on (p.id) p.organization_id, p.student_id, en.campaign_id, en.id,
             'PRACTICE_COMPLETED', p.improvement_test_id, 'SERVER', 'practice:' || p.id::text,
             date_trunc('minute', p.completed_at), p.completed_at
      from practice_attempts p
      join engagement_notifications en
        on en.student_id = p.student_id and en.sent_at is not null and p.completed_at >= en.sent_at
      join engagement_campaigns c on c.id = en.campaign_id
        and p.completed_at < en.sent_at + make_interval(days => c.attribution_days)
      where p.organization_id = ${organizationId} and p.status = 'COMPLETED'
        and p.student_id is not null and p.completed_at >= ${since}
      order by p.id, en.sent_at desc
      on conflict do nothing
    `.execute(this.db);
  }

  async organizationsWithNotifications(since: Date): Promise<string[]> {
    const result = await sql<{ organization_id: string }>`
      select distinct organization_id from engagement_notifications where queued_at >= ${since}
    `.execute(this.db);
    return result.rows.map((row) => row.organization_id);
  }
}
