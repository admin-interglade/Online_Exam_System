import { z } from 'zod';

import { paginationQuerySchema } from '../../common/http/pagination.js';
import {
  DETECTION_EVENT_TYPES,
  PROCTOR_EVENT_TYPES,
  SERVER_EVENT_TYPES,
} from '../exam-runner/index.js';
import { AUDIO_MONITORING_MODES, PROCTORING_ACTIONS } from '../system-settings/index.js';

/** Requests and responses of webcam monitoring (docs/exam-monitoring-api.md). */

export const attemptParamsSchema = z.strictObject({ attemptId: z.uuid() });
export const snapshotParamsSchema = z.strictObject({
  attemptId: z.uuid(),
  snapshotId: z.uuid(),
});

const DETECTION_TYPES = ['NO_FACE', 'MULTIPLE_FACES', 'FACE_TURNED_AWAY', 'FACE_MISMATCH'] as const;

export const snapshotBodySchema = z
  .strictObject({
    /** Chosen by the browser once per snapshot and reused on every retry. */
    snapshotId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Use 8 to 64 letters, digits, - and _'),
    capturedAt: z.iso.datetime(),
    trigger: z.enum(['PERIODIC', 'VIOLATION']),
    /** The event that triggered a VIOLATION snapshot (e.g. TAB_SWITCH). */
    triggerEvent: z
      .string()
      .regex(/^[A-Z_]{3,40}$/)
      .optional(),
    contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    /** Base64 image, at most 512 000 bytes decoded. */
    data: z.string().min(1).max(700_000),
    /** What an on-device detector saw, kept for the reviewer; the server decides by itself. */
    clientDetections: z
      .strictObject({
        detector: z.enum(['FACE_DETECTOR']),
        faceCount: z.number().int().min(0).max(20),
      })
      .optional(),
  })
  .meta({ id: 'ExamSnapshotRequest' });
export type SnapshotBody = z.infer<typeof snapshotBodySchema>;

export const snapshotResultSchema = z
  .object({
    /** The browser's snapshot id. */
    snapshotId: z.string(),
    /** False when the attempt reached its snapshot limit: the image was not kept. */
    recorded: z.boolean(),
    /** True when this snapshot id was already stored: nothing new was written. */
    duplicate: z.boolean(),
    analysisStatus: z.enum(['RECEIVED', 'ANALYZED', 'FAILED']).nullable(),
    /** What the snapshot shows (new episodes and continuing ones alike), for the warning. */
    detections: z.array(
      z.object({ type: z.enum(DETECTION_TYPES), confidence: z.number().nullable() }),
    ),
    violationCount: z.number().int(),
    /** Only when a detection ended the exam (a FORCE_SUBMIT policy). */
    attemptStatus: z.literal('FORCED_SUBMITTED').optional(),
    /** What the proctoring rules did because of these detections (docs/proctoring-rules-api.md). */
    actions: z
      .array(
        z.object({
          action: z.enum(['WARN', 'FINAL_WARNING', 'FLAG_FOR_REVIEW', 'PAUSE', 'AUTO_SUBMIT']),
          message: z.string(),
        }),
      )
      .optional(),
    paused: z.boolean().optional(),
  })
  .meta({ id: 'ExamSnapshotResult' });
export type SnapshotResultDto = z.infer<typeof snapshotResultSchema>;

export const monitoringConfigSchema = z
  .object({
    enabled: z.boolean(),
    snapshotIntervalSeconds: z.number().int(),
    maxImageWidth: z.number().int(),
    imageQuality: z.number(),
    audio: z.object({
      mode: z.enum(AUDIO_MONITORING_MODES),
      sustainSeconds: z.number().int(),
    }),
  })
  .meta({ id: 'ExamMonitoringConfig' });
export type MonitoringConfigDto = z.infer<typeof monitoringConfigSchema>;

// --- reviewers ------------------------------------------------------------------------------

const severity = z.enum(['INFO', 'WARNING', 'CRITICAL']);
const SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;

const snapshotEvidenceSchema = z.object({
  id: z.uuid(),
  capturedAt: z.string(),
  receivedAt: z.string(),
  trigger: z.enum(['PERIODIC', 'VIOLATION']),
  triggerEvent: z.string().nullable(),
  analysisStatus: z.enum(['RECEIVED', 'ANALYZED', 'FAILED']),
  faceCount: z.number().int().nullable(),
  faceConfidence: z.number().nullable(),
  faceMatchScore: z.number().nullable(),
  flags: z.array(z.string()),
  reviewStatus: z.string(),
  /** False once retention deleted the image (the record stays until the row expires). */
  imageAvailable: z.boolean(),
  retentionUntil: z.string(),
});
export type SnapshotEvidenceDto = z.infer<typeof snapshotEvidenceSchema>;

export const evidenceSchema = z
  .object({
    attemptId: z.uuid(),
    examId: z.uuid(),
    examTitle: z.string(),
    studentId: z.uuid(),
    studentName: z.string(),
    status: z.string(),
    startedAt: z.string(),
    submittedAt: z.string().nullable(),
    policy: z.object({
      enabled: z.boolean(),
      maxViolations: z.number().int(),
      flagAfter: z.number().int(),
      action: z.enum(PROCTORING_ACTIONS),
    }),
    violationCount: z.number().int(),
    /** Read from the stored events; automated detections are signals, not verdicts. */
    events: z.array(
      z.object({
        id: z.uuid(),
        type: z.string(),
        severity,
        occurredAt: z.string(),
        receivedAt: z.string(),
        clientOccurredAt: z.string().nullable(),
        confidence: z.number().nullable(),
        snapshotId: z.uuid().nullable(),
        details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
      }),
    ),
    snapshots: z.array(snapshotEvidenceSchema),
  })
  .meta({ id: 'ExamMonitoringEvidence' });
export type EvidenceDto = z.infer<typeof evidenceSchema>;

// --- event timeline (docs/proctoring-events-api.md) --------------------------------------------

export const RECORDED_EVENT_TYPES = [
  ...PROCTOR_EVENT_TYPES,
  ...DETECTION_EVENT_TYPES,
  ...SERVER_EVENT_TYPES,
] as const;

/** `types=TAB_SWITCH,NO_FACE` (comma-separated) or repeated. */
const csvOf = <T extends string>(values: readonly [T, ...T[]]) =>
  z
    .union([z.string().max(1000), z.array(z.string().max(40)).max(50)])
    .transform((value) =>
      (Array.isArray(value) ? value : value.split(','))
        .map((item) => item.trim())
        .filter((item) => item !== ''),
    )
    .pipe(z.array(z.enum(values)).max(50));

export const timelineQuerySchema = z
  .strictObject({
    types: csvOf(RECORDED_EVENT_TYPES as unknown as [string, ...string[]]).optional(),
    severities: csvOf(SEVERITIES).optional(),
    source: z.enum(['CLIENT', 'SERVER']).optional(),
    /** `true`: only the events that count as violations. */
    violationsOnly: z.enum(['true', 'false']).optional(),
    /** Occurred at or after / before (ISO date-time). */
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
    /** `nextCursor` of the previous page. */
    cursor: z
      .string()
      .regex(/^[A-Za-z0-9_-]{8,200}$/)
      .optional(),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    error: '"from" must not be after "to".',
    path: ['from'],
  });
export type TimelineQuery = z.infer<typeof timelineQuerySchema>;

export const eventParamsSchema = z.strictObject({ attemptId: z.uuid(), eventId: z.uuid() });

const timelineEventSchema = z.object({
  id: z.uuid(),
  /** The browser's id for the event (null for server events and older clients). */
  clientEventId: z.string().nullable(),
  type: z.string(),
  severity,
  violation: z.boolean(),
  /** CLIENT: reported by the browser; SERVER: a detection or a session event. */
  source: z.enum(['CLIENT', 'SERVER']),
  /** The authoritative time: the browser's claim clamped into the attempt (server's for SERVER). */
  occurredAt: z.string(),
  /** What the browser's clock said, unchanged. */
  clientOccurredAt: z.string().nullable(),
  /** When the server stored it. */
  receivedAt: z.string(),
  sessionId: z.string().nullable(),
  questionId: z.uuid().nullable(),
  questionPosition: z.number().int().nullable(),
  sectionPosition: z.number().int().nullable(),
  sectionName: z.string().nullable(),
  confidence: z.number().nullable(),
  /** The snapshot taken with or analysed for this event, when there is one. */
  snapshot: z
    .object({
      id: z.uuid(),
      capturedAt: z.string(),
      imageAvailable: z.boolean(),
    })
    .nullable(),
  /** From the request that delivered the event. Personal data: shown to reviewers only. */
  origin: z.object({
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    correlationId: z.string().nullable(),
  }),
  device: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});
export type TimelineEventDto = z.infer<typeof timelineEventSchema>;

const attemptSummarySchema = z.object({
  attemptId: z.uuid(),
  examId: z.uuid(),
  examTitle: z.string(),
  studentId: z.uuid(),
  studentName: z.string(),
  status: z.string(),
  startedAt: z.string(),
  submittedAt: z.string().nullable(),
});

export const timelineSchema = z
  .object({
    attempt: attemptSummarySchema,
    /** Events matching the filters (all pages). */
    total: z.number().int(),
    /** In the order they happened. */
    items: z.array(timelineEventSchema),
    /** Pass as `cursor` for the next page; null on the last one. */
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'ProctoringEventTimeline' });
export type TimelineDto = z.infer<typeof timelineSchema>;

export const eventDetailSchema = z
  .object({
    attempt: attemptSummarySchema,
    event: timelineEventSchema,
    /** The full record of the event's snapshot (the image is served separately). */
    snapshot: snapshotEvidenceSchema.nullable(),
  })
  .meta({ id: 'ProctoringEventDetail' });
export type EventDetailDto = z.infer<typeof eventDetailSchema>;

// --- proctoring rules: integrity and the review queue (docs/proctoring-rules-api.md) -------------

const RULE_ACTIONS = ['WARN', 'FINAL_WARNING', 'FLAG_FOR_REVIEW', 'PAUSE', 'AUTO_SUBMIT'] as const;
const pausedBlock = z.object({ since: z.iso.datetime(), reason: z.string().nullable() }).nullable();

export const reviewQueueQuerySchema = paginationQuerySchema
  .extend({
    /** FLAGGED: in the review queue; PAUSED: held by a PAUSE rule; ALL (default): either. */
    status: z.enum(['FLAGGED', 'PAUSED', 'ALL']).default('ALL'),
  })
  .strict();
export type ReviewQueueQuery = z.infer<typeof reviewQueueQuerySchema>;

export const reviewQueueItemSchema = z
  .object({
    attemptId: z.uuid(),
    examId: z.uuid(),
    examTitle: z.string(),
    studentId: z.uuid(),
    studentName: z.string(),
    status: z.string(),
    startedAt: z.iso.datetime(),
    integrityScore: z.number(),
    reviewStatus: z.enum(['NONE', 'FLAGGED']),
    flaggedAt: z.iso.datetime().nullable(),
    paused: pausedBlock,
    /** How many rule actions were applied to the attempt. */
    appliedActions: z.number().int(),
  })
  .meta({ id: 'ProctoringReviewQueueItem' });
export type ReviewQueueItemDto = z.infer<typeof reviewQueueItemSchema>;

export const integritySchema = z
  .object({
    attemptId: z.uuid(),
    examId: z.uuid(),
    examTitle: z.string(),
    studentId: z.uuid(),
    studentName: z.string(),
    status: z.string(),
    /** 100 at the start; each event takes its rule weight off (never below 0). */
    integrityScore: z.number(),
    initialScore: z.number(),
    reviewStatus: z.enum(['NONE', 'FLAGGED']),
    flaggedAt: z.iso.datetime().nullable(),
    paused: pausedBlock,
    pauseCount: z.number().int(),
    /** TEMPLATE_RULES: the template's violation rules; PROCTORING_POLICY: the simple policy. */
    rulesSource: z.enum(['TEMPLATE_RULES', 'PROCTORING_POLICY']),
    /** The rules the attempt captured at start and is evaluated against. */
    rules: z.object({
      enabled: z.boolean(),
      events: z.array(
        z.object({ eventType: z.string(), weight: z.number(), countsAsViolation: z.boolean() }),
      ),
      thresholds: z.array(
        z.object({
          id: z.string(),
          metric: z.enum(['EVENT_COUNT', 'VIOLATION_COUNT', 'SCORE_AT_OR_BELOW']),
          eventType: z.string().optional(),
          value: z.number(),
          action: z.enum(RULE_ACTIONS),
          message: z.string().optional(),
        }),
      ),
    }),
    violationCount: z.number().int(),
    eventCounts: z.array(
      z.object({
        eventType: z.string(),
        count: z.number().int(),
        weight: z.number(),
        countsAsViolation: z.boolean(),
      }),
    ),
    /** Every threshold that fired, in order, with what was done (APPLIED) or why not (SKIPPED). */
    evaluations: z.array(
      z.object({
        id: z.uuid(),
        thresholdId: z.string(),
        metric: z.string(),
        eventType: z.string().nullable(),
        thresholdValue: z.number(),
        observedValue: z.number(),
        action: z.enum(RULE_ACTIONS),
        outcome: z.enum(['APPLIED', 'SKIPPED']),
        outcomeReason: z.string().nullable(),
        message: z.string().nullable(),
        triggeringEventId: z.uuid().nullable(),
        scoreAfter: z.number(),
        evaluatedAt: z.iso.datetime(),
      }),
    ),
  })
  .meta({ id: 'ProctoringIntegrity' });
export type IntegrityDto = z.infer<typeof integritySchema>;

export const resumePausedBodySchema = z
  .strictObject({
    /** Why the reviewer lets the student continue (kept in the audit log). */
    reason: z.string().trim().min(3).max(500),
  })
  .meta({ id: 'ResumePausedAttempt' });
export type ResumePausedBody = z.infer<typeof resumePausedBodySchema>;

export const resumePausedResultSchema = z
  .object({
    attemptId: z.uuid(),
    resumedAt: z.iso.datetime(),
    /** The new deadline: the old one moved by the time spent paused. */
    expiresAt: z.iso.datetime(),
    pausedSeconds: z.number().int(),
  })
  .meta({ id: 'ResumePausedAttemptResult' });
export type ResumePausedResultDto = z.infer<typeof resumePausedResultSchema>;
