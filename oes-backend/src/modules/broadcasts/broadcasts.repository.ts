import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type {
  BroadcastChannel,
  BroadcastStatus,
  DeliveryState,
  SkipReason,
  Targeting,
  TargetType,
} from './broadcasts.rules.js';
import type { BroadcastRow, NewBroadcastRow } from './broadcasts.tables.js';

export interface BroadcastFilters {
  readonly q?: string | undefined;
  readonly status?: BroadcastStatus | undefined;
  readonly channel?: BroadcastChannel | undefined;
  readonly targetType?: TargetType | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}

export interface BroadcastListRow extends BroadcastRow {
  created_by_name: string | null;
  cancelled_by_name: string | null;
}

export interface AudienceMember {
  user_id: string;
  email: string;
  mobile: string;
  full_name: string;
  school_name: string | null;
}

export interface StateCountRow {
  broadcast_id: string;
  channel: BroadcastChannel;
  delivery: DeliveryState;
  count: number;
}

export interface FailedDeliveryRow {
  id: string;
  user_id: string;
  full_name: string | null;
  email: string;
  mobile: string;
  channel: BroadcastChannel;
  delivery: DeliveryState;
  skip_reason: SkipReason | null;
  failure_reason: string | null;
  notification_status: string | null;
  retry_count: number | null;
  email_notification_id: string | null;
  message_notification_id: string | null;
  created_at: Date;
}

const E164 = '^\\+[1-9][0-9]{7,14}$';
const escapeLike = (term: string) => term.replace(/[\\%_]/g, (character) => `\\${character}`);
const uuids = (ids: readonly string[]) =>
  sql`array[${sql.join(ids.map((id) => sql`${id}`))}]::uuid[]`;

const SORT_COLUMNS = {
  createdAt: 'b.created_at',
  scheduledAt: 'b.scheduled_at',
  title: 'lower(b.title)',
} as const;
export type BroadcastSortField = keyof typeof SORT_COLUMNS;

/**
 * One row per recipient and channel with the state derived from the notification it links to.
 * A notification that no longer exists counts as failed (as unread for an in-app notification).
 */
const DELIVERIES = sql`
  select r.id, r.broadcast_id, r.user_id, r.channel, r.skip_reason, r.created_at,
    r.email_notification_id, r.message_notification_id,
    case
      when r.state = 'SKIPPED' then 'SKIPPED'
      when r.channel = 'IN_APP' then case when n.read_at is not null then 'READ' else 'UNREAD' end
      when r.channel = 'EMAIL' then case
        when e.status in ('QUEUED', 'PROCESSING') then 'QUEUED'
        when e.status = 'SENT' then 'SENT'
        when e.status = 'DELIVERED' then 'DELIVERED'
        else 'FAILED' end
      else case
        when m.status = 'QUEUED' then 'QUEUED'
        when m.status = 'SENT' then 'SENT'
        when m.status in ('DELIVERED', 'READ') then 'DELIVERED'
        else 'FAILED' end
    end as delivery,
    coalesce(e.status::text, m.status::text) as notification_status,
    coalesce(e.failure_reason, m.failure_reason) as failure_reason,
    coalesce(e.retry_count, m.retry_count) as retry_count
  from broadcast_recipients r
  left join email_notifications e on e.id = r.email_notification_id
  left join message_notifications m on m.id = r.message_notification_id
  left join notifications n on n.id = r.in_app_notification_id
`;

/**
 * Data access of broadcasts. Everything is scoped to the organization. The audience is always
 * computed here, from the targeting criteria: no caller supplies a list of students.
 */
export class BroadcastsRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- audience -----------------------------------------------------------------------------

  /**
   * Active students of the organization that match the criteria. LEVEL means: has a registration
   * that is not cancelled for an exam of one of the levels.
   */
  private audience(organizationId: string, targeting: Targeting): RawBuilder<unknown> {
    const parts: RawBuilder<unknown>[] = [
      sql`u.organization_id = ${organizationId}`,
      sql`u.status = 'ACTIVE'`,
      sql`exists (select 1 from user_roles ur where ur.user_id = u.id and ur.role_code = 'STUDENT')`,
    ];
    if (targeting.schoolIds.length > 0) {
      parts.push(sql`sp.school_id = any(${uuids(targeting.schoolIds)})`);
    }
    if (targeting.categoryIds.length > 0) {
      parts.push(sql`sp.category_id = any(${uuids(targeting.categoryIds)})`);
    }
    if (targeting.examLevelIds.length > 0) {
      parts.push(sql`exists (
        select 1 from exam_registrations er join exams ex on ex.id = er.exam_id
        where er.student_id = u.id and er.status <> 'CANCELLED'
          and ex.exam_level_id = any(${uuids(targeting.examLevelIds)}))`);
    }
    return sql`
      from users u
      join student_profiles sp on sp.user_id = u.id
      left join notification_preferences np on np.user_id = u.id
      where ${sql.join(parts, sql` and `)}
    `;
  }

  /** How many students match, and how many of them each channel can reach. Counts only. */
  async audienceCounts(organizationId: string, targeting: Targeting) {
    const { rows } = await sql<{ total: number; email: number; sms: number }>`
      select count(*)::int as total,
        (count(*) filter (where coalesce(np.email, true)))::int as email,
        (count(*) filter (where coalesce(np.sms, true) and u.mobile ~ ${E164}))::int as sms
      ${this.audience(organizationId, targeting)}
    `.execute(this.db);
    return rows[0] ?? { total: 0, email: 0, sms: 0 };
  }

  /** The next students of the audience after a cursor, in a stable order. */
  async audienceBatch(
    organizationId: string,
    targeting: Targeting,
    afterUserId: string | null,
    limit: number,
  ): Promise<AudienceMember[]> {
    const { rows } = await sql<AudienceMember>`
      select u.id as user_id, u.email, u.mobile, sp.full_name,
        (select s.name from schools s where s.id = sp.school_id) as school_name
      ${this.audience(organizationId, targeting)}
        ${afterUserId ? sql`and u.id > ${afterUserId}` : sql``}
      order by u.id limit ${limit}
    `.execute(this.db);
    return rows;
  }

  async targetOptions(organizationId: string) {
    const [schools, categories, examLevels] = await Promise.all([
      sql<{ id: string; name: string }>`
        select id, name from schools where organization_id = ${organizationId} order by lower(name)
      `.execute(this.db),
      sql<{ id: string; name: string }>`
        select id, name from student_categories
        where organization_id = ${organizationId} and is_active order by lower(name)
      `.execute(this.db),
      sql<{ id: string; name: string }>`
        select id, name from exam_levels
        where organization_id = ${organizationId} and is_active order by sequence
      `.execute(this.db),
    ]);
    return { schools: schools.rows, categories: categories.rows, examLevels: examLevels.rows };
  }

  /** The ids of each list that do not belong to the organization. */
  async unknownTargets(organizationId: string, targeting: Targeting) {
    const missing = async (table: string, ids: readonly string[]) => {
      if (ids.length === 0) return [];
      const { rows } = await sql<{ id: string }>`
        select id from ${sql.table(table)}
        where organization_id = ${organizationId} and id = any(${uuids(ids)})
      `.execute(this.db);
      const found = new Set(rows.map((row) => row.id));
      return ids.filter((id) => !found.has(id));
    };
    return {
      schoolIds: await missing('schools', targeting.schoolIds),
      categoryIds: await missing('student_categories', targeting.categoryIds),
      examLevelIds: await missing('exam_levels', targeting.examLevelIds),
    };
  }

  async targetNames(row: Pick<BroadcastRow, 'school_ids' | 'category_ids' | 'exam_level_ids'>) {
    const names = async (table: string, ids: readonly string[]) => {
      if (ids.length === 0) return [];
      const { rows } = await sql<{ id: string; name: string }>`
        select id, name from ${sql.table(table)} where id = any(${uuids(ids)}) order by lower(name)
      `.execute(this.db);
      return rows;
    };
    return {
      schools: await names('schools', row.school_ids),
      categories: await names('student_categories', row.category_ids),
      examLevels: await names('exam_levels', row.exam_level_ids),
    };
  }

  /** A local date and time of a time zone as an instant. */
  async localToInstant(date: string, time: string, timeZone: string): Promise<Date> {
    const { rows } = await sql<{ at: Date }>`
      select ((${date}::date + ${time}::time) at time zone ${timeZone}) as at
    `.execute(this.db);
    const at = rows[0]?.at;
    if (!at) throw new Error('The scheduled time could not be converted.');
    return at;
  }

  // --- broadcasts ---------------------------------------------------------------------------

  /** Null when the client request id was already used (see `findByClientRequest`). */
  async insert(values: NewBroadcastRow): Promise<BroadcastRow | undefined> {
    return this.db
      .insertInto('broadcasts')
      .values(values)
      .onConflict((conflict) => conflict.doNothing())
      .returningAll()
      .executeTakeFirst();
  }

  findByClientRequest(organizationId: string, clientRequestId: string) {
    return this.db
      .selectFrom('broadcasts')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('client_request_id', '=', clientRequestId)
      .executeTakeFirst();
  }

  async find(organizationId: string, id: string, lock = false) {
    const { rows } = await sql<BroadcastListRow>`
      select b.*, coalesce(c.display_name, c.email) as created_by_name,
        coalesce(x.display_name, x.email) as cancelled_by_name
      from broadcasts b
      left join users c on c.id = b.created_by
      left join users x on x.id = b.cancelled_by
      where b.organization_id = ${organizationId} and b.id = ${id}
      ${lock ? sql`for update of b` : sql``}
    `.execute(this.db);
    return rows[0];
  }

  async list(
    organizationId: string,
    filters: BroadcastFilters,
    timeZone: string,
    sort: readonly { field: BroadcastSortField; direction: 'asc' | 'desc' }[],
    page: { limit: number; offset: number },
  ): Promise<{ rows: BroadcastListRow[]; total: number }> {
    const parts: RawBuilder<unknown>[] = [sql`b.organization_id = ${organizationId}`];
    if (filters.q) {
      const pattern = `%${escapeLike(filters.q)}%`;
      parts.push(sql`(b.title ilike ${pattern} or b.reference ilike ${pattern})`);
    }
    if (filters.status) parts.push(sql`b.status = ${filters.status}`);
    if (filters.channel) parts.push(sql`${filters.channel} = any(b.channels)`);
    if (filters.targetType) parts.push(sql`b.target_type = ${filters.targetType}`);
    // The date filter is on the day the broadcast is (to be) sent, else the day it was created.
    const day = sql`coalesce(b.scheduled_at, b.created_at)`;
    if (filters.from) {
      parts.push(sql`${day} >= (${filters.from}::date)::timestamp at time zone ${timeZone}`);
    }
    if (filters.to) {
      parts.push(sql`${day} < ((${filters.to}::date + 1)::timestamp at time zone ${timeZone})`);
    }
    const where = sql.join(parts, sql` and `);
    const order = sql.join([
      ...sort.map((item) =>
        sql.raw(
          `${SORT_COLUMNS[item.field]} ${item.direction === 'desc' ? 'desc' : 'asc'} nulls last`,
        ),
      ),
      sql`b.id desc`,
    ]);
    const [rows, count] = await Promise.all([
      sql<BroadcastListRow>`
        select b.*, coalesce(c.display_name, c.email) as created_by_name,
          null::text as cancelled_by_name
        from broadcasts b left join users c on c.id = b.created_by
        where ${where} order by ${order} limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: string }>`select count(*) as total from broadcasts b where ${where}`.execute(
        this.db,
      ),
    ]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  /** Changes a broadcast that is still SCHEDULED. False when it is not (any more). */
  async updateScheduled(
    id: string,
    values: Pick<
      NewBroadcastRow,
      | 'title'
      | 'message'
      | 'target_type'
      | 'school_ids'
      | 'category_ids'
      | 'exam_level_ids'
      | 'channels'
      | 'scheduled_at'
      | 'total_recipients'
      | 'updated_by'
    >,
  ): Promise<boolean> {
    const result = await this.db
      .updateTable('broadcasts')
      .set(values)
      .where('id', '=', id)
      .where('status', '=', 'SCHEDULED')
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  /** Cancels a broadcast that is still SCHEDULED. False when processing has started. */
  async cancel(organizationId: string, id: string, userId: string, at: Date): Promise<boolean> {
    const result = await this.db
      .updateTable('broadcasts')
      .set({ status: 'CANCELLED', cancelled_at: at, cancelled_by: userId, updated_by: userId })
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .where('status', '=', 'SCHEDULED')
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }

  // --- processing ---------------------------------------------------------------------------

  /**
   * Claims one broadcast whose time has come, or whose processing was interrupted, and marks it
   * PROCESSING. `SKIP LOCKED` keeps two workers from taking the same one.
   */
  async claimDue(now: Date, lockedUntil: Date): Promise<BroadcastRow | undefined> {
    const { rows } = await sql<BroadcastRow>`
      update broadcasts set status = 'PROCESSING', locked_until = ${lockedUntil},
        started_at = coalesce(started_at, ${now})
      where id = (
        select id from broadcasts
        where recipients_resolved_at is null
          and ((status = 'SCHEDULED' and scheduled_at <= ${now})
            or (status = 'PROCESSING' and (locked_until is null or locked_until < ${now})))
        order by scheduled_at nulls first, created_at
        limit 1 for update skip locked
      )
      returning *
    `.execute(this.db);
    return rows[0];
  }

  async extendLock(id: string, lockedUntil: Date): Promise<void> {
    await this.db
      .updateTable('broadcasts')
      .set({ locked_until: lockedUntil })
      .where('id', '=', id)
      .execute();
  }

  /** Reserves a recipient on a channel. False when it was handled before (a resumed job). */
  async reserveRecipient(
    broadcastId: string,
    userId: string,
    channel: BroadcastChannel,
  ): Promise<string | null> {
    const row = await this.db
      .insertInto('broadcast_recipients')
      .values({ broadcast_id: broadcastId, user_id: userId, channel, state: 'QUEUED' })
      .onConflict((conflict) => conflict.doNothing())
      .returning('id')
      .executeTakeFirst();
    return row?.id ?? null;
  }

  async setRecipientOutcome(
    id: string,
    outcome:
      | { skipped: SkipReason }
      | { emailNotificationId: string }
      | { messageNotificationId: string }
      | { inAppNotificationId: string },
  ): Promise<void> {
    await this.db
      .updateTable('broadcast_recipients')
      .set(
        'skipped' in outcome
          ? { state: 'SKIPPED', skip_reason: outcome.skipped }
          : 'emailNotificationId' in outcome
            ? { email_notification_id: outcome.emailNotificationId }
            : 'messageNotificationId' in outcome
              ? { message_notification_id: outcome.messageNotificationId }
              : { in_app_notification_id: outcome.inAppNotificationId },
      )
      .where('id', '=', id)
      .execute();
  }

  async markResolved(id: string, at: Date): Promise<number> {
    const { rows } = await sql<{ total: number }>`
      update broadcasts set recipients_resolved_at = ${at}, locked_until = null,
        total_recipients = (
          select count(distinct user_id)::int from broadcast_recipients where broadcast_id = ${id})
      where id = ${id} returning total_recipients as total
    `.execute(this.db);
    return rows[0]?.total ?? 0;
  }

  async markFailed(id: string, reason: string, at: Date): Promise<void> {
    await this.db
      .updateTable('broadcasts')
      .set({ status: 'FAILED', failure_reason: reason, completed_at: at, locked_until: null })
      .where('id', '=', id)
      .execute();
  }

  async releaseLock(id: string, until: Date): Promise<void> {
    await this.extendLock(id, until);
  }

  /** Completes PROCESSING broadcasts whose every delivery has left the queue. */
  async completeFinished(at: Date): Promise<{ id: string; organization_id: string }[]> {
    const { rows } = await sql<{ id: string; organization_id: string }>`
      update broadcasts b set status = 'COMPLETED', completed_at = ${at}
      where b.status = 'PROCESSING' and b.recipients_resolved_at is not null
        and not exists (
          select 1 from broadcast_recipients r
          left join email_notifications e on e.id = r.email_notification_id
          left join message_notifications m on m.id = r.message_notification_id
          where r.broadcast_id = b.id and r.state = 'QUEUED'
            and (e.status in ('QUEUED', 'PROCESSING') or m.status = 'QUEUED'))
      returning b.id, b.organization_id
    `.execute(this.db);
    return rows;
  }

  // --- statistics ---------------------------------------------------------------------------

  async stateCounts(broadcastIds: readonly string[]): Promise<StateCountRow[]> {
    if (broadcastIds.length === 0) return [];
    const { rows } = await sql<StateCountRow>`
      select d.broadcast_id, d.channel, d.delivery, count(*)::int as count
      from (${DELIVERIES} where r.broadcast_id = any(${uuids(broadcastIds)})) d
      group by d.broadcast_id, d.channel, d.delivery
    `.execute(this.db);
    return rows;
  }

  /** Deliveries that failed or were never queued, newest first. */
  async failedDeliveries(
    broadcastId: string,
    channel: BroadcastChannel | undefined,
    page: { limit: number; offset: number },
  ): Promise<{ rows: FailedDeliveryRow[]; total: number }> {
    const deliveries = sql`
      (${DELIVERIES} where r.broadcast_id = ${broadcastId}
        ${channel ? sql`and r.channel = ${channel}` : sql``}) d
    `;
    const failed = sql`d.delivery in ('FAILED', 'SKIPPED')`;
    const [rows, count] = await Promise.all([
      sql<FailedDeliveryRow>`
        select d.*, sp.full_name, u.email, u.mobile
        from ${deliveries}
        join users u on u.id = d.user_id
        left join student_profiles sp on sp.user_id = d.user_id
        where ${failed}
        order by d.created_at desc, d.id limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: string }>`select count(*) as total from ${deliveries} where ${failed}`.execute(
        this.db,
      ),
    ]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  // --- channel readiness --------------------------------------------------------------------

  async channelReadiness(organizationId: string) {
    const { rows } = await sql<{
      email_template: boolean;
      sms_template: boolean;
      sms_enabled: boolean;
    }>`
      select
        exists (select 1 from email_templates t join email_template_versions v on v.template_id = t.id
          where t.organization_id = ${organizationId} and t.event_type = 'BROADCAST_ANNOUNCEMENT'
            and v.status = 'ACTIVE') as email_template,
        exists (select 1 from sms_templates t join sms_template_versions v on v.template_id = t.id
          where t.organization_id = ${organizationId} and t.event_type = 'BROADCAST_ANNOUNCEMENT'
            and v.status = 'ACTIVE') as sms_template,
        coalesce((select sms_enabled from notification_channel_settings
          where organization_id = ${organizationId}), false) as sms_enabled
    `.execute(this.db);
    return rows[0] ?? { email_template: false, sms_template: false, sms_enabled: false };
  }
}
