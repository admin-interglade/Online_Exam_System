import { z } from 'zod';

import { pageMetaSchema, paginationQuerySchema } from '../../common/http/pagination.js';

import { ALERT_DEFINITION_KEYS } from './operations.defaults.js';
import {
  LIFECYCLE,
  PROFILE_LEVELS,
  PROFILE_MODES,
  SEVERITIES,
  WINDOW_STATES,
} from './operations.tables.js';

const iso = z.string();
const nullableIso = z.string().nullable();
const nullableText = z.string().nullable();
const severity = z.enum(SEVERITIES);
const lifecycle = z.enum(LIFECYCLE);
const note = z.string().trim().min(3).max(2000);
const environmentText = z.string().trim().min(1).max(40);
const serviceText = z.string().trim().min(1).max(80);

// --- alerts -----------------------------------------------------------------------------------------

export const ALERT_RANGES = ['1h', '6h', '24h', '7d'] as const;

export const alertSummaryQuerySchema = z.object({
  environment: environmentText.optional(),
  range: z.enum(ALERT_RANGES).default('24h'),
});

export const alertSummarySchema = z.object({
  active: z.number().int(),
  bySeverity: z.object({
    P0: z.number().int(),
    P1: z.number().int(),
    P2: z.number().int(),
    P3: z.number().int(),
  }),
  byStatus: z.object({
    TRIGGERED: z.number().int(),
    ACKNOWLEDGED: z.number().int(),
    INVESTIGATING: z.number().int(),
    MITIGATED: z.number().int(),
    RESOLVED: z.number().int(),
  }),
  byService: z.array(z.object({ service: z.string(), count: z.number().int() })),
  openIncidents: z.number().int(),
  range: z.enum(ALERT_RANGES),
  asOf: iso,
});

export const alertListQuerySchema = paginationQuerySchema.extend({
  status: lifecycle.optional(),
  /** `open` = every status except RESOLVED. */
  state: z.enum(['open', 'resolved']).optional(),
  severity: severity.optional(),
  service: serviceText.optional(),
  environment: environmentText.optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

const linksSchema = z.object({
  dashboardUrl: nullableText,
  logsUrl: nullableText,
  traceUrl: nullableText,
  errorUrl: nullableText,
  runbookUrl: nullableText,
});

const runbookRefSchema = z.object({ name: z.string(), path: z.string() }).nullable();

export const alertSchema = z.object({
  id: z.uuid(),
  alertname: z.string(),
  title: z.string(),
  severity,
  status: lifecycle,
  service: nullableText,
  environment: nullableText,
  route: nullableText,
  summary: z.string(),
  description: z.string(),
  currentValue: nullableText,
  threshold: nullableText,
  labels: z.record(z.string(), z.string()),
  links: linksSchema,
  runbook: runbookRefSchema,
  startedAt: iso,
  detectedAt: iso,
  lastSeenAt: iso,
  acknowledgedAt: nullableIso,
  acknowledgedBy: z.uuid().nullable(),
  resolvedAt: nullableIso,
  occurrenceCount: z.number().int(),
  escalationLevel: z.number().int(),
  incidentId: z.uuid().nullable(),
  incidentNumber: nullableText,
});

export const alertListSchema = z.object({
  items: z.array(alertSchema),
  pagination: pageMetaSchema,
});

const eventSchema = z.object({
  eventType: z.string(),
  fromStatus: nullableText,
  toStatus: nullableText,
  note: nullableText,
  actorUserId: z.uuid().nullable(),
  occurredAt: iso,
});

export const incidentRefSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  title: z.string(),
  severity,
  status: lifecycle,
});

export const alertDetailSchema = alertSchema.extend({
  events: z.array(eventSchema),
  incident: incidentRefSchema.nullable(),
});

export const alertParamsSchema = z.object({ alertId: z.uuid() });

export const alertStatusBodySchema = z.strictObject({
  status: lifecycle,
  note: note.optional(),
});

export const acknowledgeBodySchema = z.strictObject({ note: note.optional() });

// --- incidents ----------------------------------------------------------------------------------------

export const incidentListQuerySchema = paginationQuerySchema.extend({
  status: lifecycle.optional(),
  state: z.enum(['open', 'resolved']).optional(),
  severity: severity.optional(),
  ownerUserId: z.uuid().optional(),
  service: serviceText.optional(),
});

export const incidentSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  title: z.string(),
  severity,
  status: lifecycle,
  startedAt: iso,
  detectedAt: iso,
  acknowledgedAt: nullableIso,
  mitigatedAt: nullableIso,
  resolvedAt: nullableIso,
  affectedService: nullableText,
  affectedFunctionality: nullableText,
  environment: nullableText,
  ownerUserId: z.uuid().nullable(),
  ownerEmail: nullableText,
  rootCause: nullableText,
  resolutionNotes: nullableText,
  followUpActions: z.array(z.string()),
  jiraKey: nullableText,
  runbook: nullableText,
  pagerdutyUrl: nullableText,
  alertCount: z.number().int(),
});

export const incidentListSchema = z.object({
  items: z.array(incidentSchema),
  pagination: pageMetaSchema,
});

export const incidentDetailSchema = incidentSchema.extend({
  events: z.array(eventSchema),
  alerts: z.array(
    z.object({
      id: z.uuid(),
      alertname: z.string(),
      severity,
      status: lifecycle,
      detectedAt: iso,
    }),
  ),
});

export const incidentParamsSchema = z.object({ incidentId: z.uuid() });

const jiraKey = z
  .string()
  .trim()
  .regex(/^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/, 'Use a Jira key such as OES-123.');
const runbookName = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{1,60}$/, 'Use a runbook file name such as exam-outage.');

export const createIncidentBodySchema = z.strictObject({
  title: z.string().trim().min(3).max(200),
  severity,
  alertId: z.uuid().optional(),
  affectedService: serviceText.optional(),
  affectedFunctionality: z.string().trim().min(1).max(200).optional(),
  environment: environmentText.optional(),
  ownerUserId: z.uuid().optional(),
  jiraKey: jiraKey.optional(),
  runbook: runbookName.optional(),
});

export const updateIncidentBodySchema = z.strictObject({
  status: lifecycle.optional(),
  /** Required to reopen a resolved incident, and shown in the timeline for any status change. */
  note: note.optional(),
  ownerUserId: z.uuid().nullable().optional(),
  rootCause: z.string().trim().max(2000).nullable().optional(),
  resolutionNotes: z.string().trim().max(2000).nullable().optional(),
  followUpActions: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
  affectedFunctionality: z.string().trim().min(1).max(200).nullable().optional(),
  jiraKey: jiraKey.nullable().optional(),
  runbook: runbookName.nullable().optional(),
});

export const incidentNoteBodySchema = z.strictObject({ note });

export const operatorsSchema = z.array(z.object({ id: z.uuid(), email: z.string() }));

// --- maintenance -------------------------------------------------------------------------------------

const scope = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9_.-]{0,79}$/, 'Use lower-case letters, digits, . _ or -.');

export const maintenanceBodySchema = z.strictObject({
  title: z.string().trim().min(3).max(200),
  scope: scope.default('all'),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  suppress: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
});

export const maintenancePatchBodySchema = z.strictObject({
  title: z.string().trim().min(3).max(200).optional(),
  scope: scope.optional(),
  startsAt: z.iso.datetime({ offset: true }).optional(),
  endsAt: z.iso.datetime({ offset: true }).optional(),
  suppress: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
  status: z.enum(['SCHEDULED', 'CANCELLED']).optional(),
});

export const maintenanceSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  scope: z.string(),
  startsAt: iso,
  endsAt: iso,
  suppress: z.array(z.string()),
  status: z.enum(['SCHEDULED', 'CANCELLED']),
  phase: z.enum(['UPCOMING', 'ACTIVE', 'ENDED', 'CANCELLED']),
  notifiedAt: nullableIso,
  createdBy: z.uuid().nullable(),
});

export const maintenanceListSchema = z.array(maintenanceSchema);
export const maintenanceParamsSchema = z.object({ windowId: z.uuid() });

// --- alert profiles ----------------------------------------------------------------------------------

const profileRowSchema = z.object({
  mode: z.enum(PROFILE_MODES),
  level: z.enum(PROFILE_LEVELS),
  threshold: z.number(),
  forSeconds: z.number().int(),
  severity,
  enabled: z.boolean(),
});

export const alertProfilesSchema = z.object({
  items: z.array(
    z.object({
      alertKey: z.string(),
      title: z.string(),
      category: z.string(),
      unit: z.string(),
      direction: z.enum(['above', 'below']),
      examRelated: z.boolean(),
      runbook: z.string(),
      rows: z.array(profileRowSchema),
    }),
  ),
  examWindowActive: z.boolean(),
});

export const alertProfilesBodySchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        alertKey: z.enum(ALERT_DEFINITION_KEYS as [string, ...string[]]),
        mode: z.enum(PROFILE_MODES),
        level: z.enum(PROFILE_LEVELS),
        threshold: z.number().min(0).max(1_000_000),
        forSeconds: z.number().int().min(0).max(86_400).optional(),
        severity: severity.optional(),
        enabled: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(300),
});

// --- exam windows --------------------------------------------------------------------------------------

export const examWindowSchema = z.object({
  examId: z.uuid(),
  examCode: z.string(),
  examName: z.string(),
  examCycleId: z.uuid().nullable(),
  startTime: iso,
  endTime: iso,
  prepMinutes: z.number().int(),
  gracePeriodMinutes: z.number().int(),
  alertProfile: z.enum(['exam', 'normal']),
  enabled: z.boolean(),
  state: z.enum(WINDOW_STATES),
  stateChangedAt: iso,
  profileOn: z.boolean(),
  readiness: z
    .object({ runId: z.uuid(), overall: z.enum(['ok', 'warn', 'fail']), completedAt: nullableIso })
    .nullable(),
});

export const examWindowListQuerySchema = z.object({
  state: z.enum(WINDOW_STATES).optional(),
});

export const examWindowListSchema = z.object({
  items: z.array(examWindowSchema),
  examWindowActive: z.boolean(),
});

export const examWindowParamsSchema = z.object({ examId: z.uuid() });

export const examWindowBodySchema = z.strictObject({
  prepMinutes: z.number().int().min(0).max(1440).optional(),
  gracePeriodMinutes: z.number().int().min(0).max(1440).optional(),
  alertProfile: z.enum(['exam', 'normal']).optional(),
  enabled: z.boolean().optional(),
  examCycleId: z.uuid().nullable().optional(),
});

// --- readiness -------------------------------------------------------------------------------------------

export const readinessRunBodySchema = z.strictObject({ examId: z.uuid().optional() });

export const readinessSchema = z.object({
  id: z.uuid(),
  examId: z.uuid().nullable(),
  startedAt: iso,
  completedAt: nullableIso,
  overall: z.enum(['ok', 'warn', 'fail']),
  source: z.enum(['MANUAL', 'EXAM_WINDOW']),
  results: z.array(
    z.object({
      name: z.string(),
      status: z.enum(['ok', 'warn', 'fail', 'skipped']),
      message: z.string(),
      durationMs: z.number(),
    }),
  ),
});

export const readinessLatestSchema = z.object({ latest: readinessSchema.nullable() });

// --- exam dashboard ----------------------------------------------------------------------------------------

export const examDashboardQuerySchema = z.object({
  examId: z.uuid().optional(),
  examCycleId: z.uuid().optional(),
  range: z.enum(['15m', '1h', '6h']).default('15m'),
  environment: environmentText.optional(),
});

const nullableNumber = z.number().nullable();

export const examDashboardSchema = z.object({
  asOf: iso,
  environment: z.string(),
  range: z.enum(['15m', '1h', '6h']),
  window: z.object({
    state: z.enum([...WINDOW_STATES, 'NONE'] as [string, ...string[]]),
    active: z.boolean(),
    examId: z.uuid().nullable(),
    startsAt: nullableIso,
    endsAt: nullableIso,
  }),
  sessions: z.object({
    activeStudents: z.number().int(),
    activeAttempts: z.number().int(),
    byLevel: z.record(z.string(), z.number().int()),
  }),
  rates: z.object({
    startsPerMinute: nullableNumber,
    answersSavedPerMinute: nullableNumber,
    submissionsPerMinute: nullableNumber,
  }),
  failures: z.object({
    answerSaveFailureRate: nullableNumber,
    submissionFailureRate: nullableNumber,
    answerSyncFailures: z.number().int(),
  }),
  api: z.object({
    p95Ms: nullableNumber,
    p99Ms: nullableNumber,
    http5xxRate: nullableNumber,
    requestRate: nullableNumber,
  }),
  queues: z.array(
    z.object({
      name: z.string(),
      depth: z.number().int().nullable(),
      oldestAgeSeconds: nullableNumber,
      dlq: z.number().int(),
      consumers: z.number().int().nullable(),
    }),
  ),
  evaluationBacklog: z.number().int(),
  proctorBacklog: z.number().int(),
  database: z.object({
    available: z.boolean(),
    poolActive: nullableNumber,
    poolIdle: nullableNumber,
    poolWaiting: nullableNumber,
  }),
  redis: z.object({
    status: z.enum(['healthy', 'unhealthy', 'disabled']),
    hitRate: nullableNumber,
  }),
  process: z.object({
    cpuPercent: nullableNumber,
    memoryPercent: nullableNumber,
  }),
  workers: z.array(
    z.object({
      name: z.string(),
      status: z.enum(['healthy', 'unhealthy', 'unknown']),
      active: z.number().int(),
      lastRunAt: nullableIso,
    }),
  ),
  links: z.object({ grafanaUrl: nullableText }),
});

// --- webhook ------------------------------------------------------------------------------------------------

/** Alertmanager's v4 body, read loosely: the normalizer allow-lists and sanitizes what it keeps. */
export const alertmanagerBodySchema = z.looseObject({
  version: z.string().optional(),
  status: z.string().optional(),
  alerts: z.array(z.unknown()),
});

export const webhookResultSchema = z.object({
  received: z.number().int(),
  firing: z.number().int(),
  resolved: z.number().int(),
  skipped: z.number().int(),
  incidentsCreated: z.number().int(),
});
