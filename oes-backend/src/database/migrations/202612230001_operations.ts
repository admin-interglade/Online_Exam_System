import { type Kysely, sql } from 'kysely';

import { withUpdatedAtTrigger } from '../migration-helpers.js';

/**
 * Alerting, incidents and exam-window monitoring (docs/alerting-operations-api.md).
 *
 * - `ops_alert_profiles`: the configurable threshold of an alert by mode (`normal` or `exam`) and
 *   level (`warning`, `high`, `critical`). Rows are created from the code defaults on first use;
 *   an administrator edits them, and the application exposes them as `oes_alert_threshold`.
 * - `ops_alerts` (+ events): the alerts Alertmanager reports through the webhook, one row per
 *   firing alert (a partial unique index on the fingerprint keeps a re-delivery idempotent).
 * - `ops_incidents` (+ events): the incident record of a P0/P1 alert or one opened by hand,
 *   numbered INC-<year>-<sequence>.
 * - `ops_maintenance_windows`: planned maintenance (exposed as `oes_maintenance_active`).
 * - `ops_exam_windows`: the exam-window monitoring schedule, one row per exam.
 * - `ops_readiness_runs`: the stored result of a pre-exam readiness check run.
 * - Permissions `operations:read` (Organization and Portal Admin) and `operations:manage`
 *   (Portal Admin), mirrored in the permission matrix.
 *
 * These are platform-level operational tables: they hold no student, answer or payment data.
 */
const READ = 'operations:read';
const MANAGE = 'operations:manage';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table ops_alert_profiles (
      id uuid primary key default gen_random_uuid(),
      alert_key varchar(80) not null,
      mode text not null,
      level text not null,
      threshold numeric(14, 4) not null,
      direction text not null default 'above',
      for_seconds integer not null default 300,
      severity text not null,
      unit varchar(20) not null default '',
      enabled boolean not null default true,
      updated_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_ops_alert_profiles unique (alert_key, mode, level),
      constraint ck_ops_alert_profiles_mode check (mode in ('normal', 'exam')),
      constraint ck_ops_alert_profiles_level check (level in ('warning', 'high', 'critical')),
      constraint ck_ops_alert_profiles_direction check (direction in ('above', 'below')),
      constraint ck_ops_alert_profiles_severity check (severity in ('P0', 'P1', 'P2', 'P3')),
      constraint ck_ops_alert_profiles_for check (for_seconds between 0 and 86400)
    )`.execute(db);
  await withUpdatedAtTrigger(db, 'ops_alert_profiles');

  await sql`create sequence ops_incident_seq`.execute(db);

  await sql`
    create table ops_incidents (
      id uuid primary key default gen_random_uuid(),
      number varchar(20) not null,
      title varchar(200) not null,
      severity text not null,
      status text not null default 'TRIGGERED',
      started_at timestamptz not null default now(),
      detected_at timestamptz not null default now(),
      acknowledged_at timestamptz,
      mitigated_at timestamptz,
      resolved_at timestamptz,
      affected_service varchar(80),
      affected_functionality varchar(200),
      owner_user_id uuid references users(id) on delete set null,
      root_cause varchar(2000),
      resolution_notes varchar(2000),
      follow_up_actions jsonb not null default '[]'::jsonb,
      jira_key varchar(40),
      runbook varchar(300),
      environment varchar(40),
      pagerduty_url varchar(300),
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_ops_incidents_number unique (number),
      constraint ck_ops_incidents_severity check (severity in ('P0', 'P1', 'P2', 'P3')),
      constraint ck_ops_incidents_status
        check (status in ('TRIGGERED', 'ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATED', 'RESOLVED'))
    )`.execute(db);
  await sql`create index ix_ops_incidents_status on ops_incidents (status, started_at desc)`.execute(
    db,
  );
  await withUpdatedAtTrigger(db, 'ops_incidents');

  await sql`
    create table ops_incident_events (
      id uuid primary key default gen_random_uuid(),
      incident_id uuid not null references ops_incidents(id) on delete cascade,
      event_type varchar(40) not null,
      from_status text,
      to_status text,
      note varchar(2000),
      actor_user_id uuid references users(id) on delete set null,
      occurred_at timestamptz not null default now()
    )`.execute(db);
  await sql`create index ix_ops_incident_events_incident on ops_incident_events (incident_id, occurred_at)`.execute(
    db,
  );

  await sql`
    create table ops_alerts (
      id uuid primary key default gen_random_uuid(),
      fingerprint varchar(128) not null,
      alertname varchar(120) not null,
      severity text not null,
      status text not null default 'TRIGGERED',
      service varchar(80),
      environment varchar(40),
      route varchar(200),
      summary varchar(300) not null default '',
      description varchar(1000) not null default '',
      current_value varchar(40),
      threshold varchar(40),
      labels jsonb not null default '{}'::jsonb,
      links jsonb not null default '{}'::jsonb,
      started_at timestamptz not null,
      detected_at timestamptz not null default now(),
      last_seen_at timestamptz not null default now(),
      acknowledged_at timestamptz,
      acknowledged_by uuid references users(id) on delete set null,
      resolved_at timestamptz,
      occurrence_count integer not null default 1,
      escalation_level integer not null default 0,
      incident_id uuid references ops_incidents(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint ck_ops_alerts_severity check (severity in ('P0', 'P1', 'P2', 'P3')),
      constraint ck_ops_alerts_status
        check (status in ('TRIGGERED', 'ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATED', 'RESOLVED'))
    )`.execute(db);
  // One unresolved row per fingerprint: a re-delivery of the same firing alert updates it.
  await sql`
    create unique index uq_ops_alerts_open_fingerprint on ops_alerts (fingerprint)
    where status <> 'RESOLVED'`.execute(db);
  await sql`create index ix_ops_alerts_status on ops_alerts (status, severity, detected_at desc)`.execute(
    db,
  );
  await sql`create index ix_ops_alerts_service on ops_alerts (service, environment)`.execute(db);
  await sql`create index ix_ops_alerts_incident on ops_alerts (incident_id)`.execute(db);
  await withUpdatedAtTrigger(db, 'ops_alerts');

  await sql`
    create table ops_alert_events (
      id uuid primary key default gen_random_uuid(),
      alert_id uuid not null references ops_alerts(id) on delete cascade,
      event_type varchar(40) not null,
      from_status text,
      to_status text,
      note varchar(2000),
      actor_user_id uuid references users(id) on delete set null,
      occurred_at timestamptz not null default now()
    )`.execute(db);
  await sql`create index ix_ops_alert_events_alert on ops_alert_events (alert_id, occurred_at)`.execute(
    db,
  );

  await sql`
    create table ops_maintenance_windows (
      id uuid primary key default gen_random_uuid(),
      title varchar(200) not null,
      scope varchar(80) not null default 'all',
      starts_at timestamptz not null,
      ends_at timestamptz not null,
      suppress jsonb not null default '[]'::jsonb,
      status text not null default 'SCHEDULED',
      notified_at timestamptz,
      created_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint ck_ops_maintenance_status check (status in ('SCHEDULED', 'CANCELLED')),
      constraint ck_ops_maintenance_range check (ends_at > starts_at)
    )`.execute(db);
  await sql`create index ix_ops_maintenance_range on ops_maintenance_windows (starts_at, ends_at)`.execute(
    db,
  );
  await withUpdatedAtTrigger(db, 'ops_maintenance_windows');

  await sql`
    create table ops_exam_windows (
      id uuid primary key default gen_random_uuid(),
      exam_id uuid not null references exams(id) on delete cascade,
      exam_cycle_id uuid,
      start_time timestamptz not null,
      end_time timestamptz not null,
      prep_minutes integer not null default 60,
      grace_period_minutes integer not null default 30,
      alert_profile text not null default 'exam',
      enabled boolean not null default true,
      state text not null default 'SCHEDULED',
      state_changed_at timestamptz not null default now(),
      readiness_run_id uuid,
      updated_by uuid references users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint uq_ops_exam_windows_exam unique (exam_id),
      constraint ck_ops_exam_windows_state
        check (state in ('SCHEDULED', 'PREPARING', 'ACTIVE', 'GRACE', 'DONE')),
      constraint ck_ops_exam_windows_profile check (alert_profile in ('exam', 'normal')),
      constraint ck_ops_exam_windows_minutes
        check (prep_minutes between 0 and 1440 and grace_period_minutes between 0 and 1440)
    )`.execute(db);
  await sql`create index ix_ops_exam_windows_state on ops_exam_windows (state, start_time)`.execute(
    db,
  );
  await withUpdatedAtTrigger(db, 'ops_exam_windows');

  await sql`
    create table ops_readiness_runs (
      id uuid primary key default gen_random_uuid(),
      exam_id uuid references exams(id) on delete set null,
      started_at timestamptz not null default now(),
      completed_at timestamptz,
      overall text not null default 'ok',
      results jsonb not null default '[]'::jsonb,
      triggered_by uuid references users(id) on delete set null,
      source text not null default 'MANUAL',
      constraint ck_ops_readiness_overall check (overall in ('ok', 'warn', 'fail')),
      constraint ck_ops_readiness_source check (source in ('MANUAL', 'EXAM_WINDOW'))
    )`.execute(db);
  await sql`create index ix_ops_readiness_started on ops_readiness_runs (started_at desc)`.execute(
    db,
  );

  await sql`
    insert into permissions (code, description) values
      (${READ}, 'View alerts, incidents, exam-window monitoring and readiness checks'),
      (${MANAGE}, 'Acknowledge alerts, manage incidents, maintenance windows and alert thresholds')`.execute(
    db,
  );
  await sql`
    insert into role_permissions (role_code, permission_code) values
      ('ORGANIZATION_ADMIN', ${READ}), ('PORTAL_ADMIN', ${READ}), ('PORTAL_ADMIN', ${MANAGE})`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from role_permissions where permission_code in (${READ}, ${MANAGE})`.execute(db);
  await sql`delete from permissions where code in (${READ}, ${MANAGE})`.execute(db);
  await sql`drop table ops_readiness_runs`.execute(db);
  await sql`drop table ops_exam_windows`.execute(db);
  await sql`drop table ops_maintenance_windows`.execute(db);
  await sql`drop table ops_alert_events`.execute(db);
  await sql`drop table ops_alerts`.execute(db);
  await sql`drop table ops_incident_events`.execute(db);
  await sql`drop table ops_incidents`.execute(db);
  await sql`drop sequence ops_incident_seq`.execute(db);
  await sql`drop table ops_alert_profiles`.execute(db);
}
