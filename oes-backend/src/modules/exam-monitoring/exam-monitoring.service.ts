import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { isWithinTenant, requireTenant } from '../../common/security/tenant.js';
import { generateStorageKey } from '../../common/security/upload-policy.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type {
  FaceAnalysisProvider,
  FaceAnalysisResult,
  FaceMatchProvider,
  FaceMatchResult,
} from '../../integrations/index.js';
import type { ObjectStorageProvider } from '../../integrations/storage/object-storage.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { faceReferenceForAttempt } from '../exam-identity/index.js';
import {
  type AttemptRow,
  attemptViolationCount,
  effectiveRules,
  ExamRunnerService,
  isViolation,
  lockRunningAttempt,
  proctoringRetention,
  recordAttemptEvents,
  recordAudit,
  violationTypesOf,
  weightOf,
} from '../exam-runner/index.js';
import { inspectPhoto, PHOTO_MIME, PHOTO_PROBLEM_MESSAGES } from '../student-profile/index.js';
import {
  EXAM_WEBCAM_MONITORING_SETTING,
  INITIAL_INTEGRITY_SCORE,
} from '../system-settings/index.js';

import {
  ExamMonitoringRepository,
  type ReviewAttemptRow,
  type SnapshotRow,
  type TimelineFilters,
  type TimelineRow,
} from './exam-monitoring.repository.js';
import {
  ANALYSIS_TIMEOUT_MS,
  clampCapture,
  faceMatchDue,
  findingsOf,
  type MonitoringConfig,
  newDetections,
  resolveMonitoringConfig,
} from './exam-monitoring.rules.js';
import { decodeTimelineCursor, encodeTimelineCursor } from './exam-monitoring.rules.js';
import type {
  EventDetailDto,
  EvidenceDto,
  IntegrityDto,
  MonitoringConfigDto,
  ResumePausedBody,
  ResumePausedResultDto,
  ReviewQueueItemDto,
  ReviewQueueQuery,
  SnapshotBody,
  SnapshotEvidenceDto,
  SnapshotResultDto,
  TimelineDto,
  TimelineEventDto,
  TimelineQuery,
} from './exam-monitoring.schemas.js';

export interface ExamMonitoringDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly settings: TenantSettingsProvider;
  readonly storage: ObjectStorageProvider;
  readonly faceAnalysis: FaceAnalysisProvider;
  readonly faceMatch: FaceMatchProvider;
  readonly runner: ExamRunnerService;
  readonly timeZone: string;
  readonly now?: () => Date;
}

const DETECTION_TYPES = new Set(['NO_FACE', 'MULTIPLE_FACES', 'FACE_TURNED_AWAY', 'FACE_MISMATCH']);
const numberOrNull = (value: string | null) => (value === null ? null : Number(value));

function snapshotDto(snapshot: SnapshotRow): SnapshotEvidenceDto {
  return {
    id: snapshot.id,
    capturedAt: snapshot.captured_at.toISOString(),
    receivedAt: snapshot.created_at.toISOString(),
    trigger: snapshot.capture_trigger,
    triggerEvent: snapshot.trigger_event,
    analysisStatus: snapshot.analysis_status,
    faceCount: snapshot.face_count,
    faceConfidence: numberOrNull(snapshot.face_confidence),
    faceMatchScore: numberOrNull(snapshot.face_match_score),
    flags: snapshot.flags,
    reviewStatus: snapshot.review_status,
    imageAvailable: snapshot.purged_at === null,
    retentionUntil: snapshot.retention_until.toISOString(),
  };
}

function attemptSummary(attempt: ReviewAttemptRow) {
  return {
    attemptId: attempt.id,
    examId: attempt.exam_id,
    examTitle: attempt.exam_title,
    studentId: attempt.student_id,
    studentName: attempt.student_name,
    status: attempt.status,
    startedAt: attempt.started_at.toISOString(),
    submittedAt: attempt.submitted_at ? attempt.submitted_at.toISOString() : null,
  };
}

function timelineEventDto(row: TimelineRow): TimelineEventDto {
  return {
    id: row.id,
    clientEventId: row.client_event_id,
    type: row.event_type,
    severity: row.severity,
    violation: isViolation(row.event_type),
    source: row.source,
    occurredAt: row.occurred_at.toISOString(),
    clientOccurredAt: row.client_occurred_at ? row.client_occurred_at.toISOString() : null,
    receivedAt: row.created_at.toISOString(),
    sessionId: row.session_id,
    questionId: row.question_id,
    questionPosition: row.question_position,
    sectionPosition: row.section_position,
    sectionName: row.section_name,
    confidence: numberOrNull(row.confidence),
    snapshot:
      row.snapshot_id && row.snapshot_captured_at
        ? {
            id: row.snapshot_id,
            capturedAt: row.snapshot_captured_at.toISOString(),
            imageAvailable: row.snapshot_purged_at === null,
          }
        : null,
    origin: { ip: row.client_ip, userAgent: row.user_agent, correlationId: row.correlation_id },
    device: row.device,
    details: row.details,
  };
}

/** Resolves within the timeout or gives null (a failure, a timeout or a thrown error alike). */
async function withTimeout<T>(work: () => Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        resolve(null);
      }, ms);
    });
    return await Promise.race([work(), timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Webcam and audio monitoring (docs/exam-monitoring-api.md). Students upload snapshots of their
 * own running attempt; the server stores them privately, analyzes them through the face-analysis
 * port, checks the face against the verified student now and then, and records each new
 * detection as a proctoring event linked to its snapshot. Reviewers read the evidence of attempts
 * in their tenant; every access is audited.
 */
export class ExamMonitoringService {
  constructor(private readonly deps: ExamMonitoringDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private async configOf(attempt: AttemptRow): Promise<MonitoringConfig> {
    const override = await this.deps.settings.get(
      { organizationId: attempt.organization_id, schoolId: attempt.school_id },
      EXAM_WEBCAM_MONITORING_SETTING.key,
      EXAM_WEBCAM_MONITORING_SETTING.schema,
    );
    return resolveMonitoringConfig(attempt.proctoring_enabled, override ?? null);
  }

  // --- GET /student/exam-attempts/:attemptId/monitoring --------------------------------------

  async config(
    principal: Principal,
    attemptId: string,
    sessionId: string | null,
  ): Promise<MonitoringConfigDto> {
    const attempt = await this.deps.runner.runningAttempt(principal, attemptId, sessionId);
    const config = await this.configOf(attempt);
    return {
      enabled: config.enabled,
      snapshotIntervalSeconds: config.snapshotIntervalSeconds,
      maxImageWidth: config.maxImageWidth,
      imageQuality: config.imageQuality,
      audio: { mode: config.audio, sustainSeconds: config.audioSustainSeconds },
    };
  }

  // --- POST /student/exam-attempts/:attemptId/snapshots --------------------------------------

  /**
   * Stores one snapshot. A retried `snapshotId` is answered from the stored row (nothing new is
   * written); past the attempt's limit the snapshot is accepted and dropped (`recorded: false`).
   * A failed or slow analysis stores the snapshot as FAILED with no detection: it never fails the
   * upload. A detection the previous snapshot already showed continues its episode (no new event).
   */
  async uploadSnapshot(
    principal: Principal,
    attemptId: string,
    body: SnapshotBody,
    sessionId: string | null,
  ): Promise<{ result: SnapshotResultDto; created: boolean }> {
    const attempt = await this.deps.runner.runningAttempt(principal, attemptId, sessionId);
    const config = await this.configOf(attempt);
    if (!config.enabled) {
      throw new AppError('CONFLICT', {
        message: 'Webcam monitoring is not enabled for this exam.',
      });
    }
    const now = this.now();
    const reader = new ExamMonitoringRepository(this.deps.db);
    const stored = await reader.snapshotByClientId(attempt.id, body.snapshotId);
    if (stored) return { result: await this.duplicateOf(attempt, stored), created: false };
    if ((await reader.snapshotCount(attempt.id)) >= config.maxSnapshots) {
      return {
        result: {
          snapshotId: body.snapshotId,
          recorded: false,
          duplicate: false,
          analysisStatus: null,
          detections: [],
          violationCount: await attemptViolationCount(this.deps.db, attempt),
        },
        created: false,
      };
    }

    const image = this.inspect(body);
    const claimed = new Date(body.capturedAt);
    const capturedAt = clampCapture(claimed, attempt.started_at, now);
    const storageKey = await this.store(attempt.organization_id, image);

    let outcome: Awaited<ReturnType<ExamMonitoringService['persist']>>;
    try {
      const probe = { body: image.bytes, contentType: image.contentType };
      const analysis = await withTimeout<FaceAnalysisResult>(
        () => this.deps.faceAnalysis.analyze(probe),
        ANALYSIS_TIMEOUT_MS,
      );
      const valid = analysis && Array.isArray(analysis.faces) ? analysis : null;
      const matchScore = await this.matchScore(attempt, config, valid, probe, capturedAt);
      const findings = findingsOf(valid, matchScore, config.faceMatchThreshold);
      outcome = await this.persist({
        principal,
        attempt,
        body,
        sessionId,
        now,
        capturedAt,
        clientCapturedAt: claimed,
        storageKey,
        image,
        analysisStatus: valid ? 'ANALYZED' : 'FAILED',
        findings,
        matchScore,
      });
    } catch (error) {
      await this.deleteQuietly(storageKey);
      throw error;
    }
    if (outcome.kind === 'duplicate') {
      // Another request stored the same snapshot first: keep that one.
      await this.deleteQuietly(storageKey);
      return { result: await this.duplicateOf(attempt, outcome.row), created: false };
    }
    await recordAudit(this.deps.audit, outcome.audit);
    if (outcome.forced?.created) await recordAudit(this.deps.audit, outcome.forced.audit);
    return {
      result: {
        snapshotId: body.snapshotId,
        recorded: true,
        duplicate: false,
        analysisStatus: outcome.analysisStatus,
        detections: outcome.detections,
        violationCount: outcome.violationCount,
        actions: [...outcome.actions],
        paused: outcome.paused,
        ...(outcome.forced?.attemptStatus === 'FORCED_SUBMITTED'
          ? { attemptStatus: 'FORCED_SUBMITTED' as const }
          : {}),
      },
      created: true,
    };
  }

  private async persist(input: {
    principal: Principal;
    attempt: AttemptRow;
    body: SnapshotBody;
    sessionId: string | null;
    now: Date;
    capturedAt: Date;
    clientCapturedAt: Date;
    storageKey: string;
    image: ReturnType<ExamMonitoringService['inspect']>;
    analysisStatus: 'ANALYZED' | 'FAILED';
    findings: ReturnType<typeof findingsOf>;
    matchScore: number | null;
  }) {
    const { attempt, findings } = input;
    const retention = await proctoringRetention(this.deps.settings, {
      organizationId: attempt.organization_id,
      schoolId: attempt.school_id,
    });
    const days = (count: number) => new Date(input.now.getTime() + count * 86_400_000);
    return withTransaction(this.deps.db, async (trx) => {
      const locked = await lockRunningAttempt(trx, attempt.id, input.principal.userId);
      const repository = new ExamMonitoringRepository(trx);
      const existing = await repository.snapshotByClientId(attempt.id, input.body.snapshotId);
      if (existing) return { kind: 'duplicate' as const, row: existing };
      const ongoing = await repository.ongoingFlags(attempt.id);
      const snapshotId = await repository.insertSnapshot({
        organizationId: attempt.organization_id,
        attemptId: attempt.id,
        clientSnapshotId: input.body.snapshotId,
        capturedAt: input.capturedAt,
        clientCapturedAt: input.clientCapturedAt,
        trigger: input.body.trigger,
        triggerEvent: input.body.triggerEvent ?? null,
        storageKey: input.storageKey,
        contentType: input.image.contentType,
        sizeBytes: input.image.bytes.length,
        sha256: input.image.sha256,
        analysisStatus: input.analysisStatus,
        analysisProvider: this.deps.faceAnalysis.name,
        faceCount: findings.faceCount,
        faceConfidence: findings.faceConfidence,
        faceTurnedAway: findings.turnedAway,
        faceMatchScore: input.matchScore,
        flags: findings.detections.map((detection) => detection.type),
        clientDetections: input.body.clientDetections ?? {},
        retentionUntil: days(retention.snapshotDays),
      });
      const recorded = await recordAttemptEvents(trx, {
        attempt: locked,
        events: newDetections(findings.detections, ongoing).map((detection) => ({
          type: detection.type,
          occurredAt: input.capturedAt,
          details: {
            trigger: input.body.trigger,
            provider:
              detection.type === 'FACE_MISMATCH'
                ? this.deps.faceMatch.name
                : this.deps.faceAnalysis.name,
            ...(detection.type === 'FACE_MISMATCH' && input.matchScore !== null
              ? { matchScore: input.matchScore }
              : {}),
            ...(findings.faceCount !== null ? { faceCount: findings.faceCount } : {}),
          },
          snapshotId,
          confidence: detection.confidence,
        })),
        sessionId: input.sessionId,
        now: input.now,
        timeZone: this.deps.timeZone,
        retentionDays: retention.eventDays,
      });
      return {
        kind: 'stored' as const,
        analysisStatus: input.analysisStatus,
        detections: findings.detections,
        violationCount: recorded.violationCount,
        forced: recorded.forced,
        actions: recorded.actions,
        paused: recorded.paused,
        audit: recorded.audit,
      };
    });
  }

  /** The face-match score of this snapshot, when one is due and a reference face exists. */
  private async matchScore(
    attempt: AttemptRow,
    config: MonitoringConfig,
    analysis: FaceAnalysisResult | null,
    probe: { body: Uint8Array; contentType: string },
    capturedAt: Date,
  ): Promise<number | null> {
    const oneFace = findingsOf(analysis, null, config.faceMatchThreshold).faceCount === 1;
    if (!oneFace) return null;
    const reader = new ExamMonitoringRepository(this.deps.db);
    const last = await reader.lastFaceMatchAt(attempt.id);
    if (!faceMatchDue(last, capturedAt, config.faceMatchIntervalSeconds)) return null;
    const reference = await faceReferenceForAttempt(
      { db: this.deps.db, storage: this.deps.storage },
      attempt.id,
      attempt.student_id,
    );
    if (!reference) return null;
    const result = await withTimeout<FaceMatchResult>(
      () => this.deps.faceMatch.compare({ reference, probe }),
      ANALYSIS_TIMEOUT_MS,
    );
    if (result?.outcome !== 'COMPARED') return null;
    const score = result.score;
    return Number.isFinite(score) && score >= 0 && score <= 1
      ? Math.round(score * 10_000) / 10_000
      : null;
  }

  private async duplicateOf(
    attempt: {
      id: string;
      proctoring_policy: Record<string, unknown> | null;
      violation_rules: Record<string, unknown> | null;
    },
    row: SnapshotRow,
  ): Promise<SnapshotResultDto> {
    const confidenceOf = row.face_confidence === null ? null : Number(row.face_confidence);
    return {
      snapshotId: row.client_snapshot_id ?? row.id,
      recorded: true,
      duplicate: true,
      analysisStatus: row.analysis_status,
      detections: row.flags
        .filter((flag) => DETECTION_TYPES.has(flag))
        .map((flag) => ({
          type: flag as SnapshotResultDto['detections'][number]['type'],
          confidence: flag === 'FACE_TURNED_AWAY' ? confidenceOf : null,
        })),
      violationCount: await attemptViolationCount(this.deps.db, attempt),
    };
  }

  private inspect(body: SnapshotBody) {
    const inspected = inspectPhoto(body.data, body.contentType);
    if (!inspected.ok) {
      throw AppError.validation([
        { field: 'body.data', issue: PHOTO_PROBLEM_MESSAGES[inspected.problem] },
      ]);
    }
    return {
      bytes: inspected.bytes,
      sha256: inspected.sha256,
      type: inspected.type,
      contentType: PHOTO_MIME[inspected.type],
    };
  }

  private async store(
    organizationId: string,
    image: ReturnType<ExamMonitoringService['inspect']>,
  ): Promise<string> {
    const key = generateStorageKey(organizationId, 'proctoring-snapshots', image.type);
    try {
      await this.deps.storage.putObject({
        key,
        body: image.bytes,
        contentType: image.contentType,
        checksumSha256: image.sha256,
      });
    } catch {
      throw new AppError('SERVICE_UNAVAILABLE', {
        message: 'The snapshot could not be saved. It will be sent again.',
      });
    }
    return key;
  }

  private async deleteQuietly(key: string): Promise<void> {
    try {
      await this.deps.storage.deleteObject(key);
    } catch {
      // A leftover private object is harmless; retention never sees it, which is acceptable.
    }
  }

  // --- reviewers ------------------------------------------------------------------------------

  /** The attempt a reviewer may see: in their organization (and school, when school-scoped). */
  private async reviewAttempt(principal: Principal, attemptId: string) {
    const row = await new ExamMonitoringRepository(this.deps.db).reviewAttempt(attemptId);
    if (
      !row ||
      !principal.tenant ||
      !isWithinTenant(principal.tenant, {
        organizationId: row.organization_id,
        schoolId: row.school_id,
      })
    ) {
      throw AppError.notFound('exam attempt');
    }
    return row;
  }

  async evidence(principal: Principal, attemptId: string): Promise<EvidenceDto> {
    const attempt = await this.reviewAttempt(principal, attemptId);
    const repository = new ExamMonitoringRepository(this.deps.db);
    const [events, snapshots, violationCount] = await Promise.all([
      repository.attemptEvents(attempt.id),
      repository.attemptSnapshots(attempt.id),
      attemptViolationCount(this.deps.db, attempt),
    ]);
    const policy = ExamRunnerService.proctoringPolicyOf(attempt);
    await this.deps.audit.record({
      action: 'proctoring.evidence.viewed',
      outcome: 'success',
      resource: { type: 'exam-attempt', id: attempt.id },
      metadata: { events: events.length, snapshots: snapshots.length },
    });
    return {
      attemptId: attempt.id,
      examId: attempt.exam_id,
      examTitle: attempt.exam_title,
      studentId: attempt.student_id,
      studentName: attempt.student_name,
      status: attempt.status,
      startedAt: attempt.started_at.toISOString(),
      submittedAt: attempt.submitted_at ? attempt.submitted_at.toISOString() : null,
      policy: {
        enabled: policy.enabled,
        maxViolations: policy.maxViolations,
        flagAfter: policy.flagAfter,
        action: policy.action,
      },
      violationCount,
      events: events.map((event) => ({
        id: event.id,
        type: event.event_type,
        severity: event.severity,
        occurredAt: event.occurred_at.toISOString(),
        receivedAt: event.created_at.toISOString(),
        clientOccurredAt: event.client_occurred_at ? event.client_occurred_at.toISOString() : null,
        confidence: numberOrNull(event.confidence),
        snapshotId: event.snapshot_id,
        details: event.details,
      })),
      snapshots: snapshots.map(snapshotDto),
    };
  }

  /**
   * The attempt's event log for a reviewer, filtered and paged (oldest first). IP, user agent and
   * device details are personal data: every read is audited with the filters used.
   */
  async timeline(
    principal: Principal,
    attemptId: string,
    query: TimelineQuery,
  ): Promise<TimelineDto> {
    const attempt = await this.reviewAttempt(principal, attemptId);
    const after = query.cursor === undefined ? null : decodeTimelineCursor(query.cursor);
    if (query.cursor !== undefined && after === null) {
      throw new AppError('VALIDATION_FAILED', {
        message: 'The cursor is not valid.',
        details: [{ field: 'cursor', issue: 'Use the nextCursor of the previous page.' }],
      });
    }
    const filters: TimelineFilters = {
      types: query.types,
      severities: query.severities,
      source: query.source,
      violationsOnly: query.violationsOnly === 'true',
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
    };
    const repository = new ExamMonitoringRepository(this.deps.db);
    const [total, rows] = await Promise.all([
      repository.timelineCount(attempt.id, filters),
      // One more than asked says whether there is a next page.
      repository.timeline(attempt.id, filters, { limit: query.limit + 1, after }),
    ]);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    await this.deps.audit.record({
      action: 'proctoring.timeline.viewed',
      outcome: 'success',
      resource: { type: 'exam-attempt', id: attempt.id },
      metadata: {
        returned: page.length,
        total,
        filters: {
          types: filters.types?.join(',') ?? null,
          severities: filters.severities?.join(',') ?? null,
          source: filters.source ?? null,
          violationsOnly: filters.violationsOnly ?? false,
          from: query.from ?? null,
          to: query.to ?? null,
        },
      },
    });
    return {
      attempt: attemptSummary(attempt),
      total,
      items: page.map(timelineEventDto),
      nextCursor:
        rows.length > query.limit && last
          ? encodeTimelineCursor({ occurredAt: last.occurred_at, id: last.id })
          : null,
    };
  }

  /** One event with its full snapshot record, for a reviewer; audited. */
  async eventDetail(
    principal: Principal,
    attemptId: string,
    eventId: string,
  ): Promise<EventDetailDto> {
    const attempt = await this.reviewAttempt(principal, attemptId);
    const repository = new ExamMonitoringRepository(this.deps.db);
    const event = await repository.timelineEvent(attempt.id, eventId);
    if (!event) throw AppError.notFound('proctoring event');
    const snapshot = event.snapshot_id
      ? await repository.snapshotOf(attempt.id, event.snapshot_id)
      : null;
    await this.deps.audit.record({
      action: 'proctoring.event.viewed',
      outcome: 'success',
      resource: { type: 'proctoring-event', id: event.id },
      metadata: { attemptId: attempt.id, type: event.event_type },
    });
    return {
      attempt: attemptSummary(attempt),
      event: timelineEventDto(event),
      snapshot: snapshot ? snapshotDto(snapshot) : null,
    };
  }

  /** The stored image of one snapshot; audited. 404 once retention deleted it. */
  async snapshotImage(
    principal: Principal,
    attemptId: string,
    snapshotId: string,
  ): Promise<{ body: Uint8Array; contentType: string }> {
    const attempt = await this.reviewAttempt(principal, attemptId);
    const snapshot = await new ExamMonitoringRepository(this.deps.db).snapshotOf(
      attempt.id,
      snapshotId,
    );
    if (!snapshot || snapshot.purged_at !== null) throw AppError.notFound('snapshot');
    const object = await this.deps.storage.getObject(snapshot.storage_key);
    if (!object) throw AppError.notFound('snapshot');
    await this.deps.audit.record({
      action: 'proctoring.snapshot.viewed',
      outcome: 'success',
      resource: { type: 'proctoring-snapshot', id: snapshot.id },
      metadata: { attemptId: attempt.id },
    });
    return { body: object.body, contentType: snapshot.content_type };
  }

  // --- proctoring rules (docs/proctoring-rules-api.md) -----------------------------------------

  /** Attempts flagged for review or paused by a rule, newest first. */
  async reviewQueue(
    principal: Principal,
    query: ReviewQueueQuery,
  ): Promise<{ items: ReviewQueueItemDto[]; total: number }> {
    const tenant = requireTenant(principal);
    const { rows, total } = await new ExamMonitoringRepository(this.deps.db).reviewQueue(
      { organizationId: tenant.organizationId, schoolId: tenant.schoolId ?? null },
      query.status,
      toLimitOffset(query),
    );
    return {
      total,
      items: rows.map((row) => ({
        attemptId: row.id,
        examId: row.exam_id,
        examTitle: row.exam_title,
        studentId: row.student_id,
        studentName: row.student_name,
        status: row.status,
        startedAt: row.started_at.toISOString(),
        integrityScore: Number(row.integrity_score),
        reviewStatus: row.proctoring_review_status,
        flaggedAt: row.flagged_at?.toISOString() ?? null,
        paused:
          row.paused_at && row.status === 'IN_PROGRESS'
            ? { since: row.paused_at.toISOString(), reason: row.pause_reason }
            : null,
        appliedActions: row.applied_actions,
      })),
    };
  }

  /** The attempt's integrity score, its rules and every evaluation; audited. */
  async integrity(principal: Principal, attemptId: string): Promise<IntegrityDto> {
    const attempt = await this.reviewAttempt(principal, attemptId);
    const repository = new ExamMonitoringRepository(this.deps.db);
    const effective = effectiveRules(attempt);
    const counted = new Set(violationTypesOf(effective));
    const [counts, evaluations] = await Promise.all([
      repository.eventTypeCounts(attempt.id),
      repository.ruleEvaluations(attempt.id),
    ]);
    const eventCounts = [...counts]
      .map(([eventType, count]) => ({
        eventType,
        count,
        weight: weightOf(effective, eventType),
        countsAsViolation: counted.has(eventType),
      }))
      .sort((a, b) => b.count - a.count || a.eventType.localeCompare(b.eventType));
    await this.deps.audit.record({
      action: 'proctoring.integrity.viewed',
      outcome: 'success',
      resource: { type: 'exam-attempt', id: attempt.id },
      metadata: {
        integrityScore: Number(attempt.integrity_score),
        evaluations: evaluations.length,
      },
    });
    const running = attempt.status === 'IN_PROGRESS';
    return {
      attemptId: attempt.id,
      examId: attempt.exam_id,
      examTitle: attempt.exam_title,
      studentId: attempt.student_id,
      studentName: attempt.student_name,
      status: attempt.status,
      integrityScore: Number(attempt.integrity_score),
      initialScore: INITIAL_INTEGRITY_SCORE,
      reviewStatus: attempt.proctoring_review_status,
      flaggedAt: attempt.flagged_at?.toISOString() ?? null,
      paused:
        attempt.paused_at && running
          ? { since: attempt.paused_at.toISOString(), reason: attempt.pause_reason }
          : null,
      pauseCount: attempt.pause_count,
      rulesSource: effective.source,
      rules: effective.rules,
      violationCount: eventCounts
        .filter((entry) => entry.countsAsViolation)
        .reduce((sum, entry) => sum + entry.count, 0),
      eventCounts,
      evaluations: evaluations.map((row) => ({
        id: row.id,
        thresholdId: row.threshold_id,
        metric: row.metric,
        eventType: row.event_type,
        thresholdValue: Number(row.threshold_value),
        observedValue: Number(row.observed_value),
        action: row.action as IntegrityDto['evaluations'][number]['action'],
        outcome: row.outcome,
        outcomeReason: row.outcome_reason,
        message: row.message,
        triggeringEventId: row.triggering_event_id,
        scoreAfter: Number(row.score_after),
        evaluatedAt: row.created_at.toISOString(),
      })),
    };
  }

  /**
   * Lets a paused attempt continue (Organization or Portal Admin with `attempts:force-submit`):
   * the deadline moves by the time spent paused. 409 ATTEMPT_NOT_PAUSED when it is not paused.
   */
  async resumePaused(
    principal: Principal,
    attemptId: string,
    body: ResumePausedBody,
  ): Promise<ResumePausedResultDto> {
    const attempt = await this.reviewAttempt(principal, attemptId);
    const now = this.now();
    const resumed = await withTransaction(this.deps.db, (trx) =>
      new ExamMonitoringRepository(trx).resumePaused(attempt.id, now),
    );
    if (!resumed) {
      await this.deps.audit.record({
        action: 'exam-attempts.proctoring-pause.resumed',
        outcome: 'failure',
        resource: { type: 'exam-attempt', id: attempt.id },
        metadata: { reason: 'ATTEMPT_NOT_PAUSED' },
      });
      throw new AppError('ATTEMPT_NOT_PAUSED');
    }
    const pausedSeconds = Math.max(
      0,
      Math.round((now.getTime() - resumed.pausedAt.getTime()) / 1000),
    );
    await this.deps.audit.record({
      action: 'exam-attempts.proctoring-pause.resumed',
      outcome: 'success',
      resource: { type: 'exam-attempt', id: attempt.id },
      metadata: {
        reason: body.reason,
        pausedAt: resumed.pausedAt.toISOString(),
        pausedSeconds,
        expiresAt: resumed.expiresAt.toISOString(),
      },
    });
    return {
      attemptId: attempt.id,
      resumedAt: now.toISOString(),
      expiresAt: resumed.expiresAt.toISOString(),
      pausedSeconds,
    };
  }
}

/**
 * Retention (docs/exam-monitoring-api.md): deletes the stored images of snapshots past their
 * `retention_until` (the row stays, marked `purged_at`, until the attempt is deleted) and the
 * proctoring events past theirs. A batch per run; `more` says another batch is waiting.
 */
export async function purgeExpiredMonitoringEvidence(
  deps: { db: Kysely<Database>; storage: ObjectStorageProvider },
  now: Date,
  batch = 100,
): Promise<{ purgedImages: number; deletedEvents: number; more: boolean }> {
  const repository = new ExamMonitoringRepository(deps.db);
  const expired = await repository.expiredImages(now, batch);
  let purgedImages = 0;
  for (const snapshot of expired) {
    try {
      await deps.storage.deleteObject(snapshot.storage_key);
    } catch {
      continue; // Try again next run; never mark an image purged that may still exist.
    }
    await repository.markPurged(snapshot.id, now);
    purgedImages += 1;
  }
  // The event log is append-only (migration 202612200001): only this job may delete from it.
  const deletedEvents = await withTransaction(deps.db, (trx) =>
    new ExamMonitoringRepository(trx).deleteExpiredEvents(now, batch),
  );
  return {
    purgedImages,
    deletedEvents,
    more: expired.length === batch || deletedEvents === batch,
  };
}
