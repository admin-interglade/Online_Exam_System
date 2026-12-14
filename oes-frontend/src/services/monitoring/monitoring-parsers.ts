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
  type UnknownRecord,
} from '@/services/api/response-narrowing';
import {
  type AlertEvent,
  type AlertLinks,
  type AlertPage,
  type AlertProfileGroup,
  type AlertProfiles,
  type AlertSummary,
  type CheckStatus,
  type ExamDashboard,
  type ExamWindow,
  type ExamWindows,
  type Incident,
  type IncidentDetail,
  type IncidentPage,
  LIFECYCLE_STATUSES,
  type LifecycleStatus,
  type MaintenanceWindow,
  type Operator,
  type OpsAlert,
  type OpsAlertDetail,
  type ProfileRow,
  type QueueRow,
  type ReadinessCheck,
  type ReadinessRun,
  type RelatedAlert,
  SEVERITIES,
  type Severity,
  WINDOW_STATES,
  type WindowState,
  type WorkerRow,
} from '@/types/operations';

/*
 * Strict readers for the alerting and monitoring responses (docs/alerting-operations-api.md).
 * A missing id, severity, status or count is a broken response and becomes an ApiError. Optional
 * operational fields are null when absent. Lists carry their pagination inside `data`.
 */

const CHECK_STATUSES: readonly CheckStatus[] = ['ok', 'warn', 'fail', 'skipped'];
const WINDOW_PHASES = ['UPCOMING', 'ACTIVE', 'ENDED', 'CANCELLED'] as const;
const PROFILE_MODES = ['normal', 'exam'] as const;
const PROFILE_LEVELS = ['warning', 'high', 'critical'] as const;
const OVERALL = ['ok', 'warn', 'fail'] as const;

function num(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

function nullableNum(value: unknown): number | null {
  return value === null || value === undefined ? null : num(value);
}

function nullableCount(value: unknown): number | null {
  return value === null || value === undefined ? null : count(value);
}

function optionalCount(value: unknown): number {
  return value === null || value === undefined ? 0 : count(value);
}

/** A value shown as text: a number or a string; anything else is not shown. */
function display(value: unknown): string | null {
  if (typeof value === 'string') return value === '' ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function severity(value: unknown): Severity {
  return oneOf(value, SEVERITIES);
}

function lifecycle(value: unknown): LifecycleStatus {
  return oneOf(value, LIFECYCLE_STATUSES);
}

/** A section the server may leave out: missing is an empty record, not a broken response. */
function section(value: unknown): UnknownRecord {
  return value === null || value === undefined ? {} : record(value);
}

function strings(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  return list(value)
    .filter((entry): entry is string => typeof entry === 'string' && entry !== '')
    .slice(0, 100);
}

function first(raw: UnknownRecord, ...keys: string[]): unknown {
  for (const key of keys) {
    if (raw[key] !== undefined && raw[key] !== null) return raw[key];
  }
  return null;
}

function readLinks(value: unknown): AlertLinks {
  const raw = value === null || value === undefined ? {} : record(value);
  const url = (...keys: string[]) => {
    const found = first(raw, ...keys);
    return typeof found === 'string' ? found : null;
  };
  return {
    dashboardUrl: url('dashboardUrl', 'dashboard', 'dashboard_url'),
    logsUrl: url('logsUrl', 'logs', 'logs_url'),
    traceUrl: url('traceUrl', 'trace', 'trace_url'),
    errorUrl: url('errorUrl', 'error', 'error_url'),
    runbookUrl: url('runbookUrl', 'runbook', 'runbook_url'),
  };
}

function readEvent(value: unknown): AlertEvent {
  const raw = record(value);
  const from = nullableText(raw.fromStatus);
  const to = nullableText(raw.toStatus);
  return {
    at: text(first(raw, 'occurredAt', 'at', 'createdAt')),
    type: text(first(raw, 'eventType', 'type', 'event')),
    change: from && to ? `${from} → ${to}` : to,
    note: nullableText(raw.note),
  };
}

function readEvents(value: unknown): AlertEvent[] {
  if (value === null || value === undefined) return [];
  return list(value).map(readEvent);
}

function readAlert(value: unknown): OpsAlert {
  const raw = record(value);
  const links = readLinks(raw.links);
  const runbook = raw.runbook === null || raw.runbook === undefined ? null : record(raw.runbook);
  return {
    id: text(raw.id),
    alertName: text(first(raw, 'alertname', 'alertName', 'name')),
    title: text(first(raw, 'title', 'summary')),
    severity: severity(raw.severity),
    status: lifecycle(raw.status),
    service: nullableText(raw.service),
    environment: nullableText(raw.environment),
    route: nullableText(raw.route),
    summary: text(raw.summary),
    description: nullableText(raw.description),
    runbookName: runbook ? nullableText(runbook.name) : null,
    currentValue: display(raw.currentValue),
    threshold: display(raw.threshold),
    startedAt: nullableText(raw.startedAt),
    detectedAt: text(first(raw, 'detectedAt', 'startedAt')),
    acknowledgedAt: nullableText(raw.acknowledgedAt),
    resolvedAt: nullableText(raw.resolvedAt),
    lastSeenAt: nullableText(raw.lastSeenAt),
    occurrenceCount: optionalCount(raw.occurrenceCount),
    escalationLevel: optionalCount(raw.escalationLevel),
    incidentId: nullableText(raw.incidentId),
    incidentNumber: nullableText(raw.incidentNumber),
    links,
  };
}

export function parseAlertPage(payload: unknown): AlertPage {
  return parseEnvelope(payload, 'alerts', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(readAlert), page: pageMeta(raw.pagination ?? raw.page) };
  });
}

export function parseAlertDetail(payload: unknown): OpsAlertDetail {
  return parseEnvelope(payload, 'alert', (data) => {
    const raw = record(data);
    return { ...readAlert(raw), events: readEvents(first(raw, 'events', 'history')) };
  });
}

export function parseAlertSummary(payload: unknown): AlertSummary {
  return parseEnvelope(payload, 'alert summary', (data) => {
    const raw = record(data);
    const bySeverity = record(raw.bySeverity);
    const byStatus = record(raw.byStatus);
    return {
      active: count(raw.active),
      openIncidents: optionalCount(raw.openIncidents),
      bySeverity: {
        P0: optionalCount(bySeverity.P0),
        P1: optionalCount(bySeverity.P1),
        P2: optionalCount(bySeverity.P2),
        P3: optionalCount(bySeverity.P3),
      },
      byStatus: {
        TRIGGERED: optionalCount(byStatus.TRIGGERED),
        ACKNOWLEDGED: optionalCount(byStatus.ACKNOWLEDGED),
        INVESTIGATING: optionalCount(byStatus.INVESTIGATING),
        MITIGATED: optionalCount(byStatus.MITIGATED),
        RESOLVED: optionalCount(byStatus.RESOLVED),
      },
      byService: list(raw.byService ?? []).map((entry) => {
        const row = record(entry);
        return { service: text(first(row, 'service', 'name')), count: count(row.count) };
      }),
    };
  });
}

function readIncident(value: unknown): Incident {
  const raw = record(value);
  return {
    id: text(raw.id),
    number: text(first(raw, 'number', 'incidentNumber', 'id')),
    title: text(raw.title),
    severity: severity(raw.severity),
    status: lifecycle(raw.status),
    startedAt: nullableText(raw.startedAt),
    detectedAt: nullableText(raw.detectedAt),
    acknowledgedAt: nullableText(raw.acknowledgedAt),
    mitigatedAt: nullableText(raw.mitigatedAt),
    resolvedAt: nullableText(raw.resolvedAt),
    affectedService: nullableText(raw.affectedService),
    affectedFunctionality: nullableText(raw.affectedFunctionality),
    environment: nullableText(raw.environment),
    ownerUserId: nullableText(raw.ownerUserId),
    ownerName: nullableText(first(raw, 'ownerEmail', 'ownerName')),
    rootCause: nullableText(raw.rootCause),
    resolutionNotes: nullableText(raw.resolutionNotes),
    followUpActions: strings(raw.followUpActions),
    jiraKey: nullableText(raw.jiraKey),
    runbook: nullableText(raw.runbook),
    pagerdutyUrl: nullableText(raw.pagerdutyUrl),
    alertCount: optionalCount(raw.alertCount),
  };
}

function readRelatedAlert(value: unknown): RelatedAlert {
  const raw = record(value);
  return {
    id: text(raw.id),
    alertName: text(first(raw, 'alertname', 'alertName')),
    severity: severity(raw.severity),
    status: lifecycle(raw.status),
    detectedAt: text(raw.detectedAt),
  };
}

export function parseIncidentPage(payload: unknown): IncidentPage {
  return parseEnvelope(payload, 'incidents', (data) => {
    const raw = record(data);
    return {
      items: list(raw.items).map(readIncident),
      page: pageMeta(raw.pagination ?? raw.page),
    };
  });
}

export function parseIncidentDetail(payload: unknown): IncidentDetail {
  return parseEnvelope(payload, 'incident', (data) => {
    const raw = record(data);
    return {
      ...readIncident(raw),
      events: readEvents(first(raw, 'events', 'history')),
      relatedAlerts: list(raw.alerts ?? []).map(readRelatedAlert),
    };
  });
}

function readMaintenance(value: unknown): MaintenanceWindow {
  const raw = record(value);
  return {
    id: text(raw.id),
    title: text(raw.title),
    scope: text(raw.scope),
    startsAt: text(raw.startsAt),
    endsAt: text(raw.endsAt),
    suppress: strings(raw.suppress),
    status: text(raw.status),
    phase: oneOf(raw.phase ?? 'UPCOMING', WINDOW_PHASES),
    notifiedAt: nullableText(raw.notifiedAt),
  };
}

export function parseOperators(payload: unknown): Operator[] {
  return parseEnvelope(payload, 'operators', (data) => {
    const raw = Array.isArray(data) ? { items: data } : record(data);
    return list(raw.items).map((entry) => {
      const row = record(entry);
      return { id: text(row.id), email: text(row.email) };
    });
  });
}

export function parseMaintenanceWindows(payload: unknown): MaintenanceWindow[] {
  return parseEnvelope(payload, 'maintenance windows', (data) => {
    const raw = Array.isArray(data) ? { items: data } : record(data);
    return list(raw.items).map(readMaintenance);
  });
}

export function parseMaintenanceWindow(payload: unknown): MaintenanceWindow {
  return parseEnvelope(payload, 'maintenance window', readMaintenance);
}

function readProfileRow(value: unknown): ProfileRow {
  const row = record(value);
  return {
    mode: oneOf(row.mode, PROFILE_MODES),
    level: oneOf(row.level, PROFILE_LEVELS),
    threshold: num(row.threshold),
    forSeconds: optionalCount(row.forSeconds),
    severity: severity(row.severity),
    enabled: row.enabled === undefined ? true : bool(row.enabled),
  };
}

function readProfileGroup(value: unknown): AlertProfileGroup {
  const row = record(value);
  return {
    alertKey: text(row.alertKey),
    title: text(first(row, 'title', 'alertKey')),
    category: text(row.category ?? 'general'),
    unit: text(row.unit ?? ''),
    direction: oneOf(row.direction ?? 'above', ['above', 'below'] as const),
    examRelated: row.examRelated === undefined ? false : bool(row.examRelated),
    runbook: text(row.runbook ?? ''),
    rows: list(row.rows).map(readProfileRow),
  };
}

export function parseAlertProfiles(payload: unknown): AlertProfiles {
  return parseEnvelope(payload, 'alert profiles', (data) => {
    const raw = record(data);
    return {
      items: list(raw.items).map(readProfileGroup),
      examWindowActive: raw.examWindowActive === undefined ? false : bool(raw.examWindowActive),
    };
  });
}

function readExamWindow(value: unknown): ExamWindow {
  const raw = record(value);
  const readiness =
    raw.readiness === null || raw.readiness === undefined ? null : record(raw.readiness);
  return {
    examId: text(raw.examId),
    examCode: text(raw.examCode ?? ''),
    examName: text(first(raw, 'examName', 'examCode', 'examId')),
    examCycleId: nullableText(raw.examCycleId),
    startTime: text(first(raw, 'startTime', 'startsAt')),
    endTime: text(first(raw, 'endTime', 'endsAt')),
    prepMinutes: optionalCount(raw.prepMinutes),
    gracePeriodMinutes: optionalCount(first(raw, 'gracePeriodMinutes', 'graceMinutes')),
    alertProfile: oneOf(raw.alertProfile ?? 'exam', ['exam', 'normal'] as const),
    enabled: raw.enabled === undefined ? true : bool(raw.enabled),
    state: oneOf<WindowState>(first(raw, 'state', 'status'), WINDOW_STATES),
    stateChangedAt: nullableText(raw.stateChangedAt),
    profileOn: raw.profileOn === undefined ? false : bool(raw.profileOn),
    readiness: readiness
      ? {
          overall: oneOf(readiness.overall, OVERALL),
          completedAt: nullableText(readiness.completedAt),
        }
      : null,
  };
}

export function parseExamWindows(payload: unknown): ExamWindows {
  return parseEnvelope(payload, 'exam windows', (data) => {
    const raw = Array.isArray(data) ? { items: data } : record(data);
    return {
      items: list(raw.items).map(readExamWindow),
      examWindowActive: raw.examWindowActive === undefined ? false : bool(raw.examWindowActive),
    };
  });
}

export function parseExamWindow(payload: unknown): ExamWindow {
  return parseEnvelope(payload, 'exam window', readExamWindow);
}

function readCheck(value: unknown): ReadinessCheck {
  const raw = record(value);
  return {
    name: text(raw.name),
    status: oneOf(raw.status, CHECK_STATUSES),
    message: nullableText(raw.message),
    durationMs: nullableNum(raw.durationMs),
  };
}

export function parseReadiness(payload: unknown): ReadinessRun | null {
  return parseEnvelope(payload, 'readiness', (data) => {
    if (data === null) return null;
    const outer = record(data);
    // The latest result comes wrapped as { latest }; a fresh run comes as the run itself.
    const raw = 'latest' in outer ? outer.latest : outer;
    if (raw === null) return null;
    const run = record(raw);
    return {
      id: text(run.id),
      examId: nullableText(run.examId),
      startedAt: text(run.startedAt),
      completedAt: nullableText(run.completedAt),
      overall: oneOf(run.overall, CHECK_STATUSES),
      source: nullableText(run.source),
      results: list(run.results).map(readCheck),
    };
  });
}

function readQueue(value: unknown): QueueRow {
  const raw = record(value);
  return {
    name: text(raw.name),
    depth: count(raw.depth),
    oldestAgeSeconds: nullableNum(raw.oldestAgeSeconds),
    dlq: optionalCount(first(raw, 'dlq', 'deadLetters')),
    consumers: nullableCount(raw.consumers),
  };
}

function readWorker(value: unknown): WorkerRow {
  const raw = record(value);
  return {
    name: text(raw.name),
    status: text(raw.status),
    active: nullableCount(raw.active),
    lastRunAt: nullableText(raw.lastRunAt),
  };
}

export function parseExamDashboard(payload: unknown): ExamDashboard {
  return parseEnvelope(payload, 'exam dashboard', (data) => {
    const raw = record(data);
    const window = record(raw.window);
    const sessions = section(raw.sessions);
    const rates = section(raw.rates);
    const failures = section(raw.failures);
    const api = section(raw.api);
    const database = section(raw.database);
    const redis = section(raw.redis);
    const proc = section(raw.process);
    const byLevel: Record<string, number> = {};
    for (const [level, value] of Object.entries(section(sessions.byLevel))) {
      byLevel[level] = count(value);
    }
    return {
      asOf: text(raw.asOf),
      environment: nullableText(raw.environment),
      window: {
        state: text(window.state),
        active: window.active === undefined ? false : bool(window.active),
        examId: nullableText(window.examId),
        startsAt: nullableText(window.startsAt),
        endsAt: nullableText(window.endsAt),
      },
      sessions: {
        activeStudents: nullableCount(sessions.activeStudents),
        activeAttempts: nullableCount(sessions.activeAttempts),
        byLevel,
      },
      rates: {
        startsPerMinute: nullableNum(rates.startsPerMinute),
        answersSavedPerMinute: nullableNum(rates.answersSavedPerMinute),
        submissionsPerMinute: nullableNum(rates.submissionsPerMinute),
      },
      failures: {
        answerSaveFailureRate: nullableNum(failures.answerSaveFailureRate),
        submissionFailureRate: nullableNum(failures.submissionFailureRate),
        answerSyncFailures: nullableNum(failures.answerSyncFailures),
      },
      api: {
        p95Ms: nullableNum(api.p95Ms),
        p99Ms: nullableNum(api.p99Ms),
        http5xxRate: nullableNum(api.http5xxRate),
        requestRate: nullableNum(api.requestRate),
      },
      queues: list(raw.queues ?? []).map(readQueue),
      evaluationBacklog: nullableNum(raw.evaluationBacklog),
      proctorBacklog: nullableNum(raw.proctorBacklog),
      database: {
        poolActive: nullableNum(database.poolActive),
        poolIdle: nullableNum(database.poolIdle),
        poolWaiting: nullableNum(database.poolWaiting),
        available:
          database.available === undefined || database.available === null
            ? null
            : bool(database.available),
      },
      redis: { status: nullableText(redis.status), hitRate: nullableNum(redis.hitRate) },
      process: {
        cpuPercent: nullableNum(proc.cpuPercent),
        memoryPercent: nullableNum(proc.memoryPercent),
      },
      workers: list(raw.workers ?? []).map(readWorker),
      grafanaUrl: nullableText(section(raw.links).grafanaUrl),
    };
  });
}
