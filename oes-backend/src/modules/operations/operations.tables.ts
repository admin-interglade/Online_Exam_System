import type { ColumnType, Generated } from 'kysely';

/**
 * Tables of alerting and incident response (migration 202612230001, docs/alerting-operations-api.md).
 * They are platform-level operational data: no student, answer or payment data is stored here.
 */
/** A JSON column: read as T, written as a JSON string, defaulted by the database. */
type Json<T> = ColumnType<T, string | undefined, string>;
type Numeric = ColumnType<string, string | number, string | number>;

export const SEVERITIES = ['P0', 'P1', 'P2', 'P3'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** The lifecycle of an alert and of an incident. */
export const LIFECYCLE = [
  'TRIGGERED',
  'ACKNOWLEDGED',
  'INVESTIGATING',
  'MITIGATED',
  'RESOLVED',
] as const;
export type LifecycleStatus = (typeof LIFECYCLE)[number];

export const PROFILE_MODES = ['normal', 'exam'] as const;
export type ProfileMode = (typeof PROFILE_MODES)[number];
export const PROFILE_LEVELS = ['warning', 'high', 'critical'] as const;
export type ProfileLevel = (typeof PROFILE_LEVELS)[number];
export type Direction = 'above' | 'below';

export const WINDOW_STATES = ['SCHEDULED', 'PREPARING', 'ACTIVE', 'GRACE', 'DONE'] as const;
export type WindowState = (typeof WINDOW_STATES)[number];

export type ReadinessOverall = 'ok' | 'warn' | 'fail';

export interface OpsAlertProfilesTable {
  id: Generated<string>;
  alert_key: string;
  mode: ProfileMode;
  level: ProfileLevel;
  threshold: Numeric;
  direction: Generated<Direction>;
  for_seconds: Generated<number>;
  severity: Severity;
  unit: Generated<string>;
  enabled: Generated<boolean>;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OpsIncidentsTable {
  id: Generated<string>;
  number: string;
  title: string;
  severity: Severity;
  status: Generated<LifecycleStatus>;
  started_at: Generated<Date>;
  detected_at: Generated<Date>;
  acknowledged_at: Date | null;
  mitigated_at: Date | null;
  resolved_at: Date | null;
  affected_service: string | null;
  affected_functionality: string | null;
  owner_user_id: string | null;
  root_cause: string | null;
  resolution_notes: string | null;
  follow_up_actions: Json<string[]>;
  jira_key: string | null;
  runbook: string | null;
  environment: string | null;
  pagerduty_url: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OpsIncidentEventsTable {
  id: Generated<string>;
  incident_id: string;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  actor_user_id: string | null;
  occurred_at: Generated<Date>;
}

export interface OpsAlertsTable {
  id: Generated<string>;
  fingerprint: string;
  alertname: string;
  severity: Severity;
  status: Generated<LifecycleStatus>;
  service: string | null;
  environment: string | null;
  route: string | null;
  summary: Generated<string>;
  description: Generated<string>;
  current_value: string | null;
  threshold: string | null;
  labels: Json<Record<string, string>>;
  links: Json<Record<string, string>>;
  started_at: Date;
  detected_at: Generated<Date>;
  last_seen_at: Generated<Date>;
  acknowledged_at: Date | null;
  acknowledged_by: string | null;
  resolved_at: Date | null;
  occurrence_count: Generated<number>;
  escalation_level: Generated<number>;
  incident_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OpsAlertEventsTable {
  id: Generated<string>;
  alert_id: string;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  actor_user_id: string | null;
  occurred_at: Generated<Date>;
}

export interface OpsMaintenanceWindowsTable {
  id: Generated<string>;
  title: string;
  scope: Generated<string>;
  starts_at: Date;
  ends_at: Date;
  suppress: Json<string[]>;
  status: Generated<'SCHEDULED' | 'CANCELLED'>;
  notified_at: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OpsExamWindowsTable {
  id: Generated<string>;
  exam_id: string;
  exam_cycle_id: string | null;
  start_time: Date;
  end_time: Date;
  prep_minutes: Generated<number>;
  grace_period_minutes: Generated<number>;
  alert_profile: Generated<'exam' | 'normal'>;
  enabled: Generated<boolean>;
  state: Generated<WindowState>;
  state_changed_at: Generated<Date>;
  readiness_run_id: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OpsReadinessRunsTable {
  id: Generated<string>;
  exam_id: string | null;
  started_at: Generated<Date>;
  completed_at: Date | null;
  overall: Generated<ReadinessOverall>;
  results: Json<unknown[]>;
  triggered_by: string | null;
  source: Generated<'MANUAL' | 'EXAM_WINDOW'>;
}

declare module '../../database/schema.js' {
  interface Database {
    ops_alert_profiles: OpsAlertProfilesTable;
    ops_incidents: OpsIncidentsTable;
    ops_incident_events: OpsIncidentEventsTable;
    ops_alerts: OpsAlertsTable;
    ops_alert_events: OpsAlertEventsTable;
    ops_maintenance_windows: OpsMaintenanceWindowsTable;
    ops_exam_windows: OpsExamWindowsTable;
    ops_readiness_runs: OpsReadinessRunsTable;
  }
}
