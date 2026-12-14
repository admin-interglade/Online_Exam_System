import { type Selectable, sql, type Updateable } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { DefaultProfileRow } from './operations.defaults.js';
import type { NormalizedAlert, ReadinessResult } from './operations.rules.js';
import type {
  Direction,
  LifecycleStatus,
  OpsAlertsTable,
  OpsExamWindowsTable,
  OpsIncidentsTable,
  OpsMaintenanceWindowsTable,
  ProfileLevel,
  ProfileMode,
  ReadinessOverall,
  Severity,
  WindowState,
} from './operations.tables.js';

/**
 * Data access of alerting and incident response (docs/alerting-operations-api.md). Services own
 * the transactions; every method takes an executor. Rows are platform-level: no student data.
 */
export type AlertRow = Selectable<OpsAlertsTable> & { incident_number: string | null };

export interface AlertFilters {
  readonly status?: LifecycleStatus | undefined;
  readonly state?: 'open' | 'resolved' | undefined;
  readonly severity?: Severity | undefined;
  readonly service?: string | undefined;
  readonly environment?: string | undefined;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
}

export interface ProfileRow {
  alert_key: string;
  mode: ProfileMode;
  level: ProfileLevel;
  threshold: number;
  direction: Direction;
  for_seconds: number;
  severity: Severity;
  unit: string;
  enabled: boolean;
}

export type IncidentRow = Selectable<OpsIncidentsTable> & {
  owner_email: string | null;
  alert_count: number;
};

export interface IncidentFilters {
  readonly status?: LifecycleStatus | undefined;
  readonly state?: 'open' | 'resolved' | undefined;
  readonly severity?: Severity | undefined;
  readonly ownerUserId?: string | undefined;
  readonly service?: string | undefined;
}

export interface MaintenanceRow {
  id: string;
  title: string;
  scope: string;
  starts_at: Date;
  ends_at: Date;
  suppress: string[];
  status: 'SCHEDULED' | 'CANCELLED';
  notified_at: Date | null;
  created_by: string | null;
}

export interface ExamWindowRow {
  id: string;
  exam_id: string;
  exam_code: string;
  exam_title: string;
  exam_cycle_id: string | null;
  start_time: Date;
  end_time: Date;
  prep_minutes: number;
  grace_period_minutes: number;
  alert_profile: 'exam' | 'normal';
  enabled: boolean;
  state: WindowState;
  state_changed_at: Date;
  readiness_run_id: string | null;
  readiness_overall: ReadinessOverall | null;
  readiness_completed_at: Date | null;
}

export interface ReadinessRow {
  id: string;
  exam_id: string | null;
  started_at: Date;
  completed_at: Date | null;
  overall: ReadinessOverall;
  source: 'MANUAL' | 'EXAM_WINDOW';
  results: ReadinessResult[];
}

export interface EventRow {
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  actor_user_id: string | null;
  occurred_at: Date;
}

const ALERT_COLUMNS = sql`
  a.id, a.fingerprint, a.alertname, a.severity, a.status, a.service, a.environment, a.route,
  a.summary, a.description, a.current_value, a.threshold, a.labels, a.links, a.started_at,
  a.detected_at, a.last_seen_at, a.acknowledged_at, a.acknowledged_by, a.resolved_at,
  a.occurrence_count, a.escalation_level, a.incident_id, i.number as incident_number,
  a.created_at, a.updated_at`;

const INCIDENT_COLUMNS = sql`
  i.id, i.number, i.title, i.severity, i.status, i.started_at, i.detected_at, i.acknowledged_at,
  i.mitigated_at, i.resolved_at, i.affected_service, i.affected_functionality, i.owner_user_id,
  i.root_cause, i.resolution_notes, i.follow_up_actions, i.jira_key, i.runbook, i.environment,
  i.pagerduty_url, i.created_by, i.created_at, i.updated_at, u.email as owner_email,
  (select count(*)::int from ops_alerts x where x.incident_id = i.id) as alert_count`;

const EXAM_WINDOW_COLUMNS = sql`
  w.id, w.exam_id, e.code as exam_code, e.title as exam_title, w.exam_cycle_id, w.start_time,
  w.end_time, w.prep_minutes, w.grace_period_minutes, w.alert_profile, w.enabled, w.state,
  w.state_changed_at, w.readiness_run_id, r.overall as readiness_overall,
  r.completed_at as readiness_completed_at`;

export class OperationsRepository {
  // --- alert profiles -----------------------------------------------------------------------------

  async listProfiles(db: DbExecutor): Promise<ProfileRow[]> {
    const rows = await sql<Omit<ProfileRow, 'threshold'> & { threshold: string }>`
      select alert_key, mode, level, threshold::text as threshold, direction, for_seconds,
             severity, unit, enabled
      from ops_alert_profiles order by alert_key, mode, level`.execute(db);
    return rows.rows.map((row) => ({ ...row, threshold: Number(row.threshold) }));
  }

  /** Inserts the default rows that are missing; existing (edited) rows are never touched. */
  async insertMissingProfiles(db: DbExecutor, rows: readonly DefaultProfileRow[]): Promise<void> {
    const CHUNK = 200;
    for (let start = 0; start < rows.length; start += CHUNK) {
      const chunk = rows.slice(start, start + CHUNK);
      await db
        .insertInto('ops_alert_profiles')
        .values(
          chunk.map((row) => ({
            alert_key: row.alertKey,
            mode: row.mode,
            level: row.level,
            threshold: row.threshold,
            direction: row.direction,
            for_seconds: row.forSeconds,
            severity: row.severity,
            unit: row.unit,
          })),
        )
        .onConflict((conflict) => conflict.columns(['alert_key', 'mode', 'level']).doNothing())
        .execute();
    }
  }

  async upsertProfile(
    db: DbExecutor,
    row: {
      alertKey: string;
      mode: ProfileMode;
      level: ProfileLevel;
      threshold: number;
      forSeconds?: number | undefined;
      severity?: Severity | undefined;
      enabled?: boolean | undefined;
      direction: Direction;
      unit: string;
      defaultFor: number;
      defaultSeverity: Severity;
      actorId: string | null;
    },
  ): Promise<void> {
    await sql`
      insert into ops_alert_profiles
        (alert_key, mode, level, threshold, direction, for_seconds, severity, unit, enabled, updated_by)
      values (${row.alertKey}, ${row.mode}, ${row.level}, ${row.threshold}, ${row.direction},
              ${row.forSeconds ?? row.defaultFor}, ${row.severity ?? row.defaultSeverity}, ${row.unit},
              ${row.enabled ?? true}, ${row.actorId})
      on conflict (alert_key, mode, level) do update set
        threshold = excluded.threshold,
        for_seconds = coalesce(${row.forSeconds ?? null}::int, ops_alert_profiles.for_seconds),
        severity = coalesce(${row.severity ?? null}::text, ops_alert_profiles.severity),
        enabled = coalesce(${row.enabled ?? null}::boolean, ops_alert_profiles.enabled),
        updated_by = excluded.updated_by`.execute(db);
  }

  // --- alerts -----------------------------------------------------------------------------------------

  async findOpenAlertByFingerprint(db: DbExecutor, fingerprint: string): Promise<AlertRow | null> {
    const result = await sql<AlertRow>`
      select ${ALERT_COLUMNS} from ops_alerts a left join ops_incidents i on i.id = a.incident_id
      where a.fingerprint = ${fingerprint} and a.status <> 'RESOLVED'
      for update of a`.execute(db);
    return result.rows[0] ?? null;
  }

  async insertAlert(db: DbExecutor, alert: NormalizedAlert): Promise<string | null> {
    const result = await sql<{ id: string }>`
      insert into ops_alerts
        (fingerprint, alertname, severity, service, environment, route, summary, description,
         current_value, threshold, labels, links, started_at, escalation_level)
      values (${alert.fingerprint}, ${alert.alertname}, ${alert.severity}, ${alert.service},
              ${alert.environment}, ${alert.route}, ${alert.summary}, ${alert.description},
              ${alert.currentValue}, ${alert.threshold}, ${JSON.stringify(alert.labels)}::jsonb,
              ${JSON.stringify(alert.links)}::jsonb, ${alert.startsAt}, ${alert.escalationLevel})
      on conflict (fingerprint) where status <> 'RESOLVED' do nothing
      returning id`.execute(db);
    return result.rows[0]?.id ?? null;
  }

  /** A re-delivery of a firing alert: refresh what changes and count it; never duplicate. */
  async touchAlert(db: DbExecutor, id: string, alert: NormalizedAlert): Promise<void> {
    await sql`
      update ops_alerts set
        last_seen_at = now(), occurrence_count = occurrence_count + 1, severity = ${alert.severity},
        summary = ${alert.summary}, description = ${alert.description},
        current_value = ${alert.currentValue}, threshold = ${alert.threshold},
        links = ${JSON.stringify(alert.links)}::jsonb,
        escalation_level = greatest(escalation_level, ${alert.escalationLevel})
      where id = ${id}`.execute(db);
  }

  async setAlertStatus(
    db: DbExecutor,
    id: string,
    status: LifecycleStatus,
    actorId: string | null,
    at: Date,
  ): Promise<void> {
    await sql`
      update ops_alerts set
        status = ${status},
        acknowledged_at = case when ${status} = 'ACKNOWLEDGED'
          then coalesce(acknowledged_at, ${at}) else acknowledged_at end,
        acknowledged_by = case when ${status} = 'ACKNOWLEDGED'
          then coalesce(acknowledged_by, ${actorId}::uuid) else acknowledged_by end,
        resolved_at = case when ${status} = 'RESOLVED' then ${at}::timestamptz else null end
      where id = ${id}`.execute(db);
  }

  async linkAlertToIncident(db: DbExecutor, alertId: string, incidentId: string): Promise<void> {
    await db
      .updateTable('ops_alerts')
      .set({ incident_id: incidentId })
      .where('id', '=', alertId)
      .execute();
  }

  async getAlert(db: DbExecutor, id: string, lock = false): Promise<AlertRow | null> {
    const result = await sql<AlertRow>`
      select ${ALERT_COLUMNS} from ops_alerts a left join ops_incidents i on i.id = a.incident_id
      where a.id = ${id} ${lock ? sql`for update of a` : sql``}`.execute(db);
    return result.rows[0] ?? null;
  }

  private alertWhere(filters: AlertFilters) {
    const parts = [sql`true`];
    if (filters.status) parts.push(sql`a.status = ${filters.status}`);
    if (filters.state === 'open') parts.push(sql`a.status <> 'RESOLVED'`);
    if (filters.state === 'resolved') parts.push(sql`a.status = 'RESOLVED'`);
    if (filters.severity) parts.push(sql`a.severity = ${filters.severity}`);
    if (filters.service) parts.push(sql`a.service = ${filters.service}`);
    if (filters.environment) parts.push(sql`a.environment = ${filters.environment}`);
    if (filters.from) parts.push(sql`a.detected_at >= ${filters.from}`);
    if (filters.to) parts.push(sql`a.detected_at <= ${filters.to}`);
    return sql.join(parts, sql` and `);
  }

  async listAlerts(
    db: DbExecutor,
    filters: AlertFilters,
    page: { limit: number; offset: number },
  ): Promise<{ rows: AlertRow[]; total: number }> {
    const where = this.alertWhere(filters);
    const [rows, total] = await Promise.all([
      sql<AlertRow>`
        select ${ALERT_COLUMNS} from ops_alerts a left join ops_incidents i on i.id = a.incident_id
        where ${where}
        order by (a.status = 'RESOLVED'), a.severity, a.detected_at desc
        limit ${page.limit} offset ${page.offset}`.execute(db),
      sql<{
        total: number;
      }>`select count(*)::int as total from ops_alerts a where ${where}`.execute(db),
    ]);
    return { rows: rows.rows, total: total.rows[0]?.total ?? 0 };
  }

  async alertCounts(
    db: DbExecutor,
    options: { since: Date; environment?: string | undefined },
  ): Promise<{
    active: number;
    bySeverity: { severity: Severity; count: number }[];
    byStatus: { status: LifecycleStatus; count: number }[];
    byService: { service: string; count: number }[];
  }> {
    const env = options.environment ? sql`and environment = ${options.environment}` : sql``;
    const [active, bySeverity, byStatus, byService] = await Promise.all([
      sql<{ n: number }>`
        select count(*)::int as n from ops_alerts where status <> 'RESOLVED' ${env}`.execute(db),
      sql<{ severity: Severity; count: number }>`
        select severity, count(*)::int as count from ops_alerts
        where status <> 'RESOLVED' ${env} group by severity`.execute(db),
      sql<{ status: LifecycleStatus; count: number }>`
        select status, count(*)::int as count from ops_alerts
        where (status <> 'RESOLVED' or resolved_at >= ${options.since}) ${env}
        group by status`.execute(db),
      sql<{ service: string; count: number }>`
        select coalesce(service, 'unknown') as service, count(*)::int as count from ops_alerts
        where (status <> 'RESOLVED' or resolved_at >= ${options.since}) ${env}
        group by 1 order by count desc, service limit 50`.execute(db),
    ]);
    return {
      active: active.rows[0]?.n ?? 0,
      bySeverity: bySeverity.rows,
      byStatus: byStatus.rows,
      byService: byService.rows,
    };
  }

  async appendAlertEvent(
    db: DbExecutor,
    event: {
      alertId: string;
      type: string;
      from?: string | null;
      to?: string | null;
      note?: string | null;
      actorId?: string | null;
    },
  ): Promise<void> {
    await db
      .insertInto('ops_alert_events')
      .values({
        alert_id: event.alertId,
        event_type: event.type,
        from_status: event.from ?? null,
        to_status: event.to ?? null,
        note: event.note ?? null,
        actor_user_id: event.actorId ?? null,
      })
      .execute();
  }

  async alertEvents(db: DbExecutor, alertId: string): Promise<EventRow[]> {
    return db
      .selectFrom('ops_alert_events')
      .select(['event_type', 'from_status', 'to_status', 'note', 'actor_user_id', 'occurred_at'])
      .where('alert_id', '=', alertId)
      .orderBy('occurred_at')
      .limit(200)
      .execute();
  }

  async alertsOfIncident(db: DbExecutor, incidentId: string) {
    return db
      .selectFrom('ops_alerts')
      .select(['id', 'alertname', 'severity', 'status', 'detected_at'])
      .where('incident_id', '=', incidentId)
      .orderBy('detected_at')
      .limit(100)
      .execute();
  }

  async openAlertGauges(db: DbExecutor): Promise<{ severity: Severity; count: number }[]> {
    const rows = await sql<{ severity: Severity; count: number }>`
      select severity, count(*)::int as count from ops_alerts
      where status <> 'RESOLVED' group by severity`.execute(db);
    return rows.rows;
  }

  // --- incidents ---------------------------------------------------------------------------------------

  async nextIncidentSequence(db: DbExecutor): Promise<number> {
    const row = await sql<{ n: string }>`select nextval('ops_incident_seq')::text as n`.execute(db);
    return Number(row.rows[0]?.n ?? 0);
  }

  /** An open incident of the same alert name, service and environment (so a flap joins it). */
  async findOpenIncidentFor(
    db: DbExecutor,
    alertname: string,
    service: string | null,
    environment: string | null,
  ): Promise<string | null> {
    const row = await sql<{ id: string }>`
      select i.id from ops_incidents i
      where i.status <> 'RESOLVED'
        and exists (
          select 1 from ops_alerts a
          where a.incident_id = i.id and a.alertname = ${alertname}
            and a.service is not distinct from ${service}
            and a.environment is not distinct from ${environment})
      order by i.started_at desc limit 1`.execute(db);
    return row.rows[0]?.id ?? null;
  }

  async insertIncident(
    db: DbExecutor,
    values: {
      number: string;
      title: string;
      severity: Severity;
      startedAt: Date;
      detectedAt: Date;
      affectedService: string | null;
      affectedFunctionality: string | null;
      environment: string | null;
      ownerUserId: string | null;
      jiraKey: string | null;
      runbook: string | null;
      pagerdutyUrl: string | null;
      createdBy: string | null;
    },
  ): Promise<string> {
    const row = await db
      .insertInto('ops_incidents')
      .values({
        number: values.number,
        title: values.title,
        severity: values.severity,
        started_at: values.startedAt,
        detected_at: values.detectedAt,
        affected_service: values.affectedService,
        affected_functionality: values.affectedFunctionality,
        environment: values.environment,
        owner_user_id: values.ownerUserId,
        jira_key: values.jiraKey,
        runbook: values.runbook,
        pagerduty_url: values.pagerdutyUrl,
        created_by: values.createdBy,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async getIncident(db: DbExecutor, id: string, lock = false): Promise<IncidentRow | null> {
    const result = await sql<IncidentRow>`
      select ${INCIDENT_COLUMNS} from ops_incidents i left join users u on u.id = i.owner_user_id
      where i.id = ${id} ${lock ? sql`for update of i` : sql``}`.execute(db);
    return result.rows[0] ?? null;
  }

  async listIncidents(
    db: DbExecutor,
    filters: IncidentFilters,
    page: { limit: number; offset: number },
  ): Promise<{ rows: IncidentRow[]; total: number }> {
    const parts = [sql`true`];
    if (filters.status) parts.push(sql`i.status = ${filters.status}`);
    if (filters.state === 'open') parts.push(sql`i.status <> 'RESOLVED'`);
    if (filters.state === 'resolved') parts.push(sql`i.status = 'RESOLVED'`);
    if (filters.severity) parts.push(sql`i.severity = ${filters.severity}`);
    if (filters.ownerUserId) parts.push(sql`i.owner_user_id = ${filters.ownerUserId}`);
    if (filters.service) parts.push(sql`i.affected_service = ${filters.service}`);
    const where = sql.join(parts, sql` and `);
    const [rows, total] = await Promise.all([
      sql<IncidentRow>`
        select ${INCIDENT_COLUMNS} from ops_incidents i left join users u on u.id = i.owner_user_id
        where ${where}
        order by (i.status = 'RESOLVED'), i.severity, i.started_at desc
        limit ${page.limit} offset ${page.offset}`.execute(db),
      sql<{ total: number }>`
        select count(*)::int as total from ops_incidents i where ${where}`.execute(db),
    ]);
    return { rows: rows.rows, total: total.rows[0]?.total ?? 0 };
  }

  async updateIncident(
    db: DbExecutor,
    id: string,
    patch: Updateable<OpsIncidentsTable>,
  ): Promise<void> {
    if (Object.keys(patch).length === 0) return;
    await db.updateTable('ops_incidents').set(patch).where('id', '=', id).execute();
  }

  async appendIncidentEvent(
    db: DbExecutor,
    event: {
      incidentId: string;
      type: string;
      from?: string | null;
      to?: string | null;
      note?: string | null;
      actorId?: string | null;
    },
  ): Promise<void> {
    await db
      .insertInto('ops_incident_events')
      .values({
        incident_id: event.incidentId,
        event_type: event.type,
        from_status: event.from ?? null,
        to_status: event.to ?? null,
        note: event.note ?? null,
        actor_user_id: event.actorId ?? null,
      })
      .execute();
  }

  async incidentEvents(db: DbExecutor, incidentId: string): Promise<EventRow[]> {
    return db
      .selectFrom('ops_incident_events')
      .select(['event_type', 'from_status', 'to_status', 'note', 'actor_user_id', 'occurred_at'])
      .where('incident_id', '=', incidentId)
      .orderBy('occurred_at')
      .limit(500)
      .execute();
  }

  async openIncidentGauges(db: DbExecutor): Promise<{ severity: Severity; count: number }[]> {
    const rows = await sql<{ severity: Severity; count: number }>`
      select severity, count(*)::int as count from ops_incidents
      where status <> 'RESOLVED' group by severity`.execute(db);
    return rows.rows;
  }

  async openIncidentCount(db: DbExecutor): Promise<number> {
    const row = await sql<{ n: number }>`
      select count(*)::int as n from ops_incidents where status <> 'RESOLVED'`.execute(db);
    return row.rows[0]?.n ?? 0;
  }

  async userExists(db: DbExecutor, id: string): Promise<boolean> {
    const row = await db.selectFrom('users').select('id').where('id', '=', id).executeTakeFirst();
    return row !== undefined;
  }

  async operators(db: DbExecutor): Promise<{ id: string; email: string }[]> {
    const rows = await sql<{ id: string; email: string }>`
      select distinct u.id, u.email from users u
      join user_roles r on r.user_id = u.id
      where r.role_code in ('PORTAL_ADMIN', 'ORGANIZATION_ADMIN') and u.status = 'ACTIVE'
      order by u.email limit 200`.execute(db);
    return rows.rows;
  }

  // --- maintenance --------------------------------------------------------------------------------------

  async listMaintenance(db: DbExecutor): Promise<MaintenanceRow[]> {
    const rows = await sql<MaintenanceRow>`
      select id, title, scope, starts_at, ends_at, suppress, status, notified_at, created_by
      from ops_maintenance_windows
      where ends_at > now() - interval '30 days' order by starts_at desc limit 200`.execute(db);
    return rows.rows;
  }

  async getMaintenance(db: DbExecutor, id: string): Promise<MaintenanceRow | null> {
    const row = await sql<MaintenanceRow>`
      select id, title, scope, starts_at, ends_at, suppress, status, notified_at, created_by
      from ops_maintenance_windows where id = ${id}`.execute(db);
    return row.rows[0] ?? null;
  }

  async insertMaintenance(
    db: DbExecutor,
    values: {
      title: string;
      scope: string;
      startsAt: Date;
      endsAt: Date;
      suppress: string[];
      createdBy: string | null;
    },
  ): Promise<string> {
    const row = await db
      .insertInto('ops_maintenance_windows')
      .values({
        title: values.title,
        scope: values.scope,
        starts_at: values.startsAt,
        ends_at: values.endsAt,
        suppress: JSON.stringify(values.suppress),
        created_by: values.createdBy,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async updateMaintenance(
    db: DbExecutor,
    id: string,
    patch: Updateable<OpsMaintenanceWindowsTable>,
  ): Promise<void> {
    if (Object.keys(patch).length === 0) return;
    await db.updateTable('ops_maintenance_windows').set(patch).where('id', '=', id).execute();
  }

  async deleteMaintenance(db: DbExecutor, id: string): Promise<void> {
    await db.deleteFrom('ops_maintenance_windows').where('id', '=', id).execute();
  }

  async maintenanceForGauges(
    db: DbExecutor,
  ): Promise<{ scope: string; starts_at: Date; ends_at: Date }[]> {
    const rows = await sql<{ scope: string; starts_at: Date; ends_at: Date }>`
      select scope, starts_at, ends_at from ops_maintenance_windows
      where status = 'SCHEDULED' and ends_at > now() and starts_at < now() + interval '1 day'`.execute(
      db,
    );
    return rows.rows;
  }

  // --- exam windows --------------------------------------------------------------------------------------

  /** The exams whose window matters now: published, with a window that has not long ended. */
  async examsForWindows(db: DbExecutor): Promise<{ id: string; starts_at: Date; ends_at: Date }[]> {
    const rows = await sql<{ id: string; starts_at: Date; ends_at: Date }>`
      select e.id, e.starts_at, e.ends_at from exams e
      where e.status = 'PUBLISHED' and e.starts_at is not null and e.ends_at is not null
        and e.ends_at > now() - interval '3 days'
        and e.starts_at < now() + interval '30 days'`.execute(db);
    return rows.rows;
  }

  async upsertExamWindow(
    db: DbExecutor,
    values: { examId: string; start: Date; end: Date; prep: number; grace: number },
  ): Promise<void> {
    await db
      .insertInto('ops_exam_windows')
      .values({
        exam_id: values.examId,
        start_time: values.start,
        end_time: values.end,
        prep_minutes: values.prep,
        grace_period_minutes: values.grace,
      })
      .onConflict((conflict) =>
        conflict.column('exam_id').doUpdateSet({ start_time: values.start, end_time: values.end }),
      )
      .execute();
  }

  async listExamWindows(db: DbExecutor, state?: WindowState): Promise<ExamWindowRow[]> {
    const rows = await sql<ExamWindowRow>`
      select ${EXAM_WINDOW_COLUMNS}
      from ops_exam_windows w join exams e on e.id = w.exam_id
      left join ops_readiness_runs r on r.id = w.readiness_run_id
      where w.end_time > now() - interval '3 days' ${state ? sql`and w.state = ${state}` : sql``}
      order by w.start_time limit 200`.execute(db);
    return rows.rows;
  }

  async getExamWindow(db: DbExecutor, examId: string): Promise<ExamWindowRow | null> {
    const rows = await sql<ExamWindowRow>`
      select ${EXAM_WINDOW_COLUMNS}
      from ops_exam_windows w join exams e on e.id = w.exam_id
      left join ops_readiness_runs r on r.id = w.readiness_run_id
      where w.exam_id = ${examId}`.execute(db);
    return rows.rows[0] ?? null;
  }

  async updateExamWindow(
    db: DbExecutor,
    examId: string,
    patch: Updateable<OpsExamWindowsTable>,
  ): Promise<void> {
    if (Object.keys(patch).length === 0) return;
    await db.updateTable('ops_exam_windows').set(patch).where('exam_id', '=', examId).execute();
  }

  /** Moves a window to a new state once: only the caller whose update matched owns the transition. */
  async transitionExamWindow(
    db: DbExecutor,
    examId: string,
    from: WindowState,
    to: WindowState,
  ): Promise<boolean> {
    const result = await sql<{ id: string }>`
      update ops_exam_windows set state = ${to}, state_changed_at = now()
      where exam_id = ${examId} and state = ${from}
      returning id`.execute(db);
    return result.rows.length > 0;
  }

  async examExists(db: DbExecutor, examId: string): Promise<boolean> {
    const row = await db
      .selectFrom('exams')
      .select('id')
      .where('id', '=', examId)
      .executeTakeFirst();
    return row !== undefined;
  }

  // --- readiness -------------------------------------------------------------------------------------------

  async insertReadiness(
    db: DbExecutor,
    run: {
      examId: string | null;
      startedAt: Date;
      overall: ReadinessOverall;
      results: readonly ReadinessResult[];
      triggeredBy: string | null;
      source: 'MANUAL' | 'EXAM_WINDOW';
    },
  ): Promise<string> {
    const row = await db
      .insertInto('ops_readiness_runs')
      .values({
        exam_id: run.examId,
        started_at: run.startedAt,
        completed_at: new Date(),
        overall: run.overall,
        results: JSON.stringify(run.results),
        triggered_by: run.triggeredBy,
        source: run.source,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async latestReadiness(db: DbExecutor, examId?: string): Promise<ReadinessRow | null> {
    const rows = await sql<ReadinessRow>`
      select id, exam_id, started_at, completed_at, overall, source, results
      from ops_readiness_runs
      ${examId ? sql`where exam_id = ${examId}` : sql``}
      order by started_at desc limit 1`.execute(db);
    return rows.rows[0] ?? null;
  }

  // --- exam dashboard (aggregates only) ----------------------------------------------------------------------

  async examActivity(
    db: DbExecutor,
    options: { seconds: number; examId?: string | undefined },
  ): Promise<{ starts: number; saves: number; submissions: number }> {
    const exam = options.examId ? sql`and a.exam_id = ${options.examId}` : sql``;
    const since = sql`now() - make_interval(secs => ${options.seconds})`;
    const [starts, submissions, saves] = await Promise.all([
      sql<{ n: number }>`
        select count(*)::int as n from exam_attempts a where a.started_at >= ${since} ${exam}`.execute(
        db,
      ),
      sql<{ n: number }>`
        select count(*)::int as n from exam_attempts a
        where a.submitted_at >= ${since} ${exam}`.execute(db),
      sql<{ n: number }>`
        select count(*)::int as n from attempt_answers w
        join exam_attempts a on a.id = w.attempt_id
        where w.updated_at >= ${since} ${exam}`.execute(db),
    ]);
    return {
      starts: starts.rows[0]?.n ?? 0,
      submissions: submissions.rows[0]?.n ?? 0,
      saves: saves.rows[0]?.n ?? 0,
    };
  }

  async activeSessions(
    db: DbExecutor,
    examId?: string,
  ): Promise<{ attempts: number; students: number; byLevel: Record<string, number> }> {
    const exam = examId ? sql`and a.exam_id = ${examId}` : sql``;
    const rows = await sql<{ level: string | null; attempts: number; students: number }>`
      select 'LEVEL_' || el.sequence::text as level, count(*)::int as attempts,
             count(distinct a.student_id)::int as students
      from exam_attempts a
      join exams e on e.id = a.exam_id
      left join exam_levels el on el.id = e.exam_level_id
      where a.status = 'IN_PROGRESS' and a.expires_at > now() ${exam}
      group by 1`.execute(db);
    const byLevel: Record<string, number> = { LEVEL_1: 0, LEVEL_2: 0, LEVEL_3: 0 };
    let attempts = 0;
    let students = 0;
    for (const row of rows.rows) {
      const key = row.level && row.level in byLevel ? row.level : 'OTHER';
      byLevel[key] = (byLevel[key] ?? 0) + row.attempts;
      attempts += row.attempts;
      students += row.students;
    }
    return { attempts, students, byLevel };
  }
}
