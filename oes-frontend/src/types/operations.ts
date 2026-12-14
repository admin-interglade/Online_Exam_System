/**
 * Alerting, incidents and exam-window monitoring (oes-backend docs/alerting-operations-api.md).
 * Everything here is an aggregate or an operational label: no student, payment or credential data.
 */

export const SEVERITIES = ['P0', 'P1', 'P2', 'P3'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const LIFECYCLE_STATUSES = [
  'TRIGGERED',
  'ACKNOWLEDGED',
  'INVESTIGATING',
  'MITIGATED',
  'RESOLVED',
] as const;
export type LifecycleStatus = (typeof LIFECYCLE_STATUSES)[number];

export const ENVIRONMENTS = ['production', 'staging', 'development'] as const;
export const ALERT_RANGES = ['1h', '6h', '24h', '7d'] as const;
export type AlertRange = (typeof ALERT_RANGES)[number];
export const DASHBOARD_RANGES = ['15m', '1h', '6h'] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

export interface PageInfo {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface AlertLinks {
  dashboardUrl: string | null;
  logsUrl: string | null;
  traceUrl: string | null;
  errorUrl: string | null;
  runbookUrl: string | null;
}

export interface AlertEvent {
  at: string;
  type: string;
  /** "TRIGGERED → ACKNOWLEDGED" for a status change; null for other events. */
  change: string | null;
  note: string | null;
}

export interface OpsAlert {
  id: string;
  alertName: string;
  title: string;
  severity: Severity;
  status: LifecycleStatus;
  service: string | null;
  environment: string | null;
  route: string | null;
  summary: string;
  description: string | null;
  /** The runbook file the alert points to, when it has one (a name, not a link). */
  runbookName: string | null;
  currentValue: string | null;
  threshold: string | null;
  startedAt: string | null;
  detectedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  lastSeenAt: string | null;
  occurrenceCount: number;
  escalationLevel: number;
  incidentId: string | null;
  incidentNumber: string | null;
  links: AlertLinks;
}

export interface OpsAlertDetail extends OpsAlert {
  events: AlertEvent[];
}

export interface AlertPage {
  items: OpsAlert[];
  page: PageInfo;
}

export interface AlertSummary {
  active: number;
  openIncidents: number;
  bySeverity: Record<Severity, number>;
  byStatus: Record<LifecycleStatus, number>;
  byService: { service: string; count: number }[];
}

export interface AlertQuery {
  status: string | null;
  severity: string | null;
  service: string | null;
  environment: string | null;
  range: AlertRange;
  page: number;
  pageSize: number;
}

export interface Incident {
  id: string;
  number: string;
  title: string;
  severity: Severity;
  status: LifecycleStatus;
  startedAt: string | null;
  detectedAt: string | null;
  acknowledgedAt: string | null;
  mitigatedAt: string | null;
  resolvedAt: string | null;
  affectedService: string | null;
  affectedFunctionality: string | null;
  environment: string | null;
  ownerUserId: string | null;
  /** The owner's sign-in name as the server shows it (an e-mail address). */
  ownerName: string | null;
  rootCause: string | null;
  resolutionNotes: string | null;
  followUpActions: string[];
  jiraKey: string | null;
  /** A runbook file name such as exam-outage. */
  runbook: string | null;
  /** The on-call platform's incident link, when one exists. */
  pagerdutyUrl: string | null;
  alertCount: number;
}

export interface RelatedAlert {
  id: string;
  alertName: string;
  severity: Severity;
  status: LifecycleStatus;
  detectedAt: string;
}

export interface IncidentDetail extends Incident {
  events: AlertEvent[];
  relatedAlerts: RelatedAlert[];
}

export interface IncidentPage {
  items: Incident[];
  page: PageInfo;
}

export interface IncidentQuery {
  status: string | null;
  severity: string | null;
  ownerUserId: string | null;
  page: number;
  pageSize: number;
}

/** Fields an admin can change on an incident (`PUT /incidents/:id`). */
export interface IncidentUpdate {
  status?: LifecycleStatus;
  /** `null` clears the owner. */
  ownerUserId?: string | null;
  rootCause?: string | null;
  resolutionNotes?: string | null;
  followUpActions?: string[];
  jiraKey?: string | null;
  runbook?: string | null;
  /** Needed when reopening a resolved incident. */
  note?: string;
}

/** Optional fields are left out when empty: the server refuses nulls here. */
export interface IncidentCreate {
  title: string;
  severity: Severity;
  affectedService?: string;
  affectedFunctionality?: string;
  alertId?: string;
}

/** Someone who can own an incident (an operations administrator). */
export interface Operator {
  id: string;
  email: string;
}

export interface MaintenanceWindow {
  id: string;
  title: string;
  scope: string;
  startsAt: string;
  endsAt: string;
  suppress: string[];
  status: string;
  phase: 'UPCOMING' | 'ACTIVE' | 'ENDED' | 'CANCELLED';
  notifiedAt: string | null;
}

export interface MaintenanceInput {
  title: string;
  scope: string;
  startsAt: string;
  endsAt: string;
  suppress: string[];
}

export type ProfileMode = 'normal' | 'exam';
export type ProfileLevel = 'warning' | 'high' | 'critical';

export interface ProfileRow {
  mode: ProfileMode;
  level: ProfileLevel;
  threshold: number;
  forSeconds: number;
  severity: Severity;
  enabled: boolean;
}

export interface AlertProfileGroup {
  alertKey: string;
  title: string;
  category: string;
  unit: string;
  direction: 'above' | 'below';
  examRelated: boolean;
  runbook: string;
  rows: ProfileRow[];
}

export interface AlertProfiles {
  items: AlertProfileGroup[];
  examWindowActive: boolean;
}

/** One changed threshold, as the server's PUT takes it. */
export interface AlertProfileUpdate {
  alertKey: string;
  mode: ProfileMode;
  level: ProfileLevel;
  threshold: number;
  forSeconds: number;
  severity: Severity;
  enabled: boolean;
}

export const WINDOW_STATES = ['SCHEDULED', 'PREPARING', 'ACTIVE', 'GRACE', 'DONE'] as const;
export type WindowState = (typeof WINDOW_STATES)[number];

export interface ExamWindow {
  examId: string;
  examCode: string;
  examName: string;
  examCycleId: string | null;
  startTime: string;
  endTime: string;
  prepMinutes: number;
  gracePeriodMinutes: number;
  alertProfile: 'exam' | 'normal';
  enabled: boolean;
  state: WindowState;
  stateChangedAt: string | null;
  profileOn: boolean;
  readiness: { overall: CheckStatusValue; completedAt: string | null } | null;
}

export type CheckStatusValue = 'ok' | 'warn' | 'fail';

export interface ExamWindows {
  items: ExamWindow[];
  examWindowActive: boolean;
}

export interface ExamWindowUpdate {
  prepMinutes: number;
  gracePeriodMinutes: number;
  alertProfile: 'exam' | 'normal';
  enabled: boolean;
}

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'skipped';

export interface ReadinessCheck {
  name: string;
  status: CheckStatus;
  message: string | null;
  durationMs: number | null;
}

export interface ReadinessRun {
  id: string;
  examId: string | null;
  startedAt: string;
  completedAt: string | null;
  overall: CheckStatus;
  source: string | null;
  results: ReadinessCheck[];
}

export interface QueueRow {
  name: string;
  depth: number;
  oldestAgeSeconds: number | null;
  dlq: number;
  consumers: number | null;
}

export interface WorkerRow {
  name: string;
  status: string;
  active: number | null;
  lastRunAt: string | null;
}

export interface ExamDashboard {
  asOf: string;
  environment: string | null;
  window: {
    state: string;
    active: boolean;
    examId: string | null;
    startsAt: string | null;
    endsAt: string | null;
  };
  sessions: {
    activeStudents: number | null;
    activeAttempts: number | null;
    byLevel: Record<string, number>;
  };
  rates: {
    startsPerMinute: number | null;
    answersSavedPerMinute: number | null;
    submissionsPerMinute: number | null;
  };
  failures: {
    answerSaveFailureRate: number | null;
    submissionFailureRate: number | null;
    answerSyncFailures: number | null;
  };
  api: {
    p95Ms: number | null;
    p99Ms: number | null;
    http5xxRate: number | null;
    requestRate: number | null;
  };
  queues: QueueRow[];
  evaluationBacklog: number | null;
  proctorBacklog: number | null;
  database: {
    poolActive: number | null;
    poolIdle: number | null;
    poolWaiting: number | null;
    available: boolean | null;
  };
  redis: { status: string | null; hitRate: number | null };
  process: { cpuPercent: number | null; memoryPercent: number | null };
  workers: WorkerRow[];
  /** Link to the infrastructure dashboard of the monitoring platform. */
  grafanaUrl: string | null;
}

export interface ExamDashboardQuery {
  examId: string | null;
  examCycleId: string | null;
  range: DashboardRange;
  environment: string | null;
}
