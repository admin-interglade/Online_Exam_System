import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';
import { VIOLATION_TYPES } from '../exam-runner/index.js';

export interface SnapshotRow {
  id: string;
  client_snapshot_id: string | null;
  captured_at: Date;
  created_at: Date;
  capture_trigger: 'PERIODIC' | 'VIOLATION';
  trigger_event: string | null;
  analysis_status: 'RECEIVED' | 'ANALYZED' | 'FAILED';
  face_count: number | null;
  face_confidence: string | null;
  face_match_score: string | null;
  flags: string[];
  review_status: string;
  storage_key: string;
  content_type: string;
  purged_at: Date | null;
  retention_until: Date;
}

export interface ReviewAttemptRow {
  id: string;
  organization_id: string;
  school_id: string | null;
  exam_id: string;
  exam_title: string;
  student_id: string;
  student_name: string;
  status: string;
  started_at: Date;
  submitted_at: Date | null;
  proctoring_policy: Record<string, unknown> | null;
  violation_rules: Record<string, unknown> | null;
  /** numeric text, 0 to 100 */
  integrity_score: string;
  proctoring_review_status: 'NONE' | 'FLAGGED';
  flagged_at: Date | null;
  paused_at: Date | null;
  pause_reason: string | null;
  pause_count: number;
  expires_at: Date;
}

export interface RuleEvaluationRow {
  id: string;
  threshold_id: string;
  metric: string;
  event_type: string | null;
  threshold_value: string;
  observed_value: string;
  action: string;
  outcome: 'APPLIED' | 'SKIPPED';
  outcome_reason: string | null;
  message: string | null;
  triggering_event_id: string | null;
  score_after: string;
  rules_source: string;
  created_at: Date;
}

export interface ReviewQueueRow {
  id: string;
  exam_id: string;
  exam_title: string;
  student_id: string;
  student_name: string;
  status: string;
  started_at: Date;
  integrity_score: string;
  proctoring_review_status: 'NONE' | 'FLAGGED';
  flagged_at: Date | null;
  paused_at: Date | null;
  pause_reason: string | null;
  applied_actions: number;
}

export interface EventRow {
  id: string;
  event_type: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  occurred_at: Date;
  created_at: Date;
  client_occurred_at: Date | null;
  confidence: string | null;
  snapshot_id: string | null;
  details: Record<string, string | number | boolean | null>;
}

/** One row of the event timeline, with its question, section and snapshot. */
export interface TimelineRow {
  id: string;
  client_event_id: string | null;
  event_type: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  source: 'CLIENT' | 'SERVER';
  occurred_at: Date;
  client_occurred_at: Date | null;
  created_at: Date;
  session_id: string | null;
  question_id: string | null;
  question_position: number | null;
  section_position: number | null;
  section_name: string | null;
  confidence: string | null;
  snapshot_id: string | null;
  snapshot_captured_at: Date | null;
  snapshot_purged_at: Date | null;
  client_ip: string | null;
  user_agent: string | null;
  correlation_id: string | null;
  device: Record<string, string | number | boolean | null>;
  details: Record<string, string | number | boolean | null>;
}

export interface TimelineFilters {
  types?: readonly string[] | undefined;
  severities?: readonly string[] | undefined;
  source?: 'CLIENT' | 'SERVER' | undefined;
  violationsOnly?: boolean | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
}

const TIMELINE_COLUMNS = sql`
  e.id, e.client_event_id, e.event_type, e.severity, e.source, e.occurred_at,
  e.client_occurred_at, e.created_at, e.session_id, e.question_id, q.position as question_position,
  coalesce(q.section_position, e.section_position) as section_position,
  coalesce(q.section_name, (
    select section_name from exam_attempt_questions
    where attempt_id = e.attempt_id and section_position = e.section_position limit 1
  )) as section_name,
  e.confidence, s.id as snapshot_id, s.captured_at as snapshot_captured_at,
  s.purged_at as snapshot_purged_at, e.client_ip, e.user_agent, e.correlation_id, e.device,
  e.details`;

// The snapshot is the one the server analysed for the event, else the one the browser took for it.
const TIMELINE_JOINS = sql`
  left join exam_attempt_questions q
    on q.attempt_id = e.attempt_id and q.question_id = e.question_id
  left join proctoring_snapshots s
    on s.attempt_id = e.attempt_id
   and (s.id = e.snapshot_id
        or (e.snapshot_id is null and s.client_snapshot_id = e.client_snapshot_ref))`;

const DETECTION_FLAGS = sql.raw(`array['NO_FACE', 'MULTIPLE_FACES', 'FACE_TURNED_AWAY']`);

/** Data access for webcam monitoring. Every student read is scoped by the attempt the runner checked. */
export class ExamMonitoringRepository {
  constructor(readonly db: DbExecutor) {}

  async snapshotByClientId(attemptId: string, clientSnapshotId: string) {
    const { rows } = await sql<SnapshotRow>`
      select * from proctoring_snapshots
      where attempt_id = ${attemptId} and client_snapshot_id = ${clientSnapshotId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  async snapshotCount(attemptId: string): Promise<number> {
    const { rows } = await sql<{ n: string }>`
      select count(*) as n from proctoring_snapshots where attempt_id = ${attemptId}
    `.execute(this.db);
    return Number(rows[0]?.n ?? 0);
  }

  /** When the attempt's face was last checked against the verified face (null: never). */
  async lastFaceMatchAt(attemptId: string): Promise<Date | null> {
    const { rows } = await sql<{ at: Date | null }>`
      select max(captured_at) as at from proctoring_snapshots
      where attempt_id = ${attemptId} and face_match_score is not null
    `.execute(this.db);
    return rows[0]?.at ?? null;
  }

  /**
   * The detections still running before a new snapshot: the face flags of the latest analyzed
   * snapshot and, from the latest face-matched one, FACE_MISMATCH.
   */
  async ongoingFlags(attemptId: string): Promise<string[]> {
    const { rows } = await sql<{ flags: string[] | null; mismatch: boolean | null }>`
      select
        (select array(select unnest(flags) intersect select unnest(${DETECTION_FLAGS}))
           from proctoring_snapshots
           where attempt_id = ${attemptId} and analysis_status = 'ANALYZED'
           order by captured_at desc, created_at desc limit 1) as flags,
        (select 'FACE_MISMATCH' = any(flags)
           from proctoring_snapshots
           where attempt_id = ${attemptId} and face_match_score is not null
           order by captured_at desc, created_at desc limit 1) as mismatch
    `.execute(this.db);
    const row = rows[0];
    return [...(row?.flags ?? []), ...(row?.mismatch ? ['FACE_MISMATCH'] : [])];
  }

  async insertSnapshot(values: {
    organizationId: string;
    attemptId: string;
    clientSnapshotId: string;
    capturedAt: Date;
    clientCapturedAt: Date;
    trigger: 'PERIODIC' | 'VIOLATION';
    triggerEvent: string | null;
    storageKey: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
    analysisStatus: 'ANALYZED' | 'FAILED';
    analysisProvider: string;
    faceCount: number | null;
    faceConfidence: number | null;
    faceTurnedAway: boolean | null;
    faceMatchScore: number | null;
    flags: string[];
    clientDetections: Record<string, unknown>;
    retentionUntil: Date;
  }): Promise<string> {
    const { rows } = await sql<{ id: string }>`
      insert into proctoring_snapshots
        (organization_id, attempt_id, client_snapshot_id, captured_at, client_captured_at,
         capture_trigger, trigger_event, storage_key, content_type, size_bytes, sha256,
         analysis_status, analysis_provider, face_count, face_confidence, face_turned_away,
         face_match_score, flags, client_detections, retention_until)
      values (${values.organizationId}, ${values.attemptId}, ${values.clientSnapshotId},
              ${values.capturedAt}, ${values.clientCapturedAt}, ${values.trigger},
              ${values.triggerEvent}, ${values.storageKey}, ${values.contentType},
              ${values.sizeBytes}, ${values.sha256}, ${values.analysisStatus},
              ${values.analysisProvider}, ${values.faceCount}, ${values.faceConfidence},
              ${values.faceTurnedAway}, ${values.faceMatchScore}, ${values.flags}::text[],
              ${JSON.stringify(values.clientDetections)}::jsonb, ${values.retentionUntil})
      returning id
    `.execute(this.db);
    const id = rows[0]?.id;
    if (!id) throw new Error('Snapshot insert returned no id');
    return id;
  }

  // --- reviewers --------------------------------------------------------------------------------

  async reviewAttempt(attemptId: string): Promise<ReviewAttemptRow | null> {
    const { rows } = await sql<ReviewAttemptRow>`
      select a.id, a.organization_id, a.school_id, a.exam_id, e.title as exam_title,
             a.student_id,
             coalesce(sp.full_name, '') as student_name,
             a.status, a.started_at, a.submitted_at, a.proctoring_policy, a.violation_rules,
             a.integrity_score, a.proctoring_review_status, a.flagged_at, a.paused_at,
             a.pause_reason, a.pause_count, a.expires_at
      from exam_attempts a
      join exams e on e.id = a.exam_id
      left join student_profiles sp on sp.user_id = a.student_id
      where a.id = ${attemptId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  async attemptEvents(attemptId: string): Promise<EventRow[]> {
    const { rows } = await sql<EventRow>`
      select id, event_type, severity, occurred_at, created_at, client_occurred_at, confidence,
             snapshot_id, details
      from proctoring_events where attempt_id = ${attemptId}
      order by occurred_at, created_at, id
    `.execute(this.db);
    return rows;
  }

  async attemptSnapshots(attemptId: string): Promise<SnapshotRow[]> {
    const { rows } = await sql<SnapshotRow>`
      select * from proctoring_snapshots where attempt_id = ${attemptId}
      order by captured_at, created_at, id
    `.execute(this.db);
    return rows;
  }

  async snapshotOf(attemptId: string, snapshotId: string): Promise<SnapshotRow | null> {
    const { rows } = await sql<SnapshotRow>`
      select * from proctoring_snapshots where attempt_id = ${attemptId} and id = ${snapshotId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  /** The filtered conditions of a timeline query (the attempt is always the first). */
  private static timelineWhere(attemptId: string, filters: TimelineFilters): RawBuilder<unknown> {
    const conditions: RawBuilder<unknown>[] = [sql`e.attempt_id = ${attemptId}`];
    if (filters.types?.length) {
      conditions.push(sql`e.event_type = any(${[...filters.types]}::text[])`);
    }
    if (filters.severities?.length) {
      conditions.push(sql`e.severity = any(${[...filters.severities]}::text[])`);
    }
    if (filters.source) conditions.push(sql`e.source = ${filters.source}`);
    if (filters.violationsOnly) {
      conditions.push(sql`e.event_type = any(${[...VIOLATION_TYPES]}::text[])`);
    }
    if (filters.from) conditions.push(sql`e.occurred_at >= ${filters.from}`);
    if (filters.to) conditions.push(sql`e.occurred_at <= ${filters.to}`);
    return sql.join(conditions, sql` and `);
  }

  /** How many events of the attempt match the filters. */
  async timelineCount(attemptId: string, filters: TimelineFilters): Promise<number> {
    const { rows } = await sql<{ n: string }>`
      select count(*) as n from proctoring_events e
      where ${ExamMonitoringRepository.timelineWhere(attemptId, filters)}
    `.execute(this.db);
    return Number(rows[0]?.n ?? 0);
  }

  /** A page of the attempt's events in the order they happened, after `after` when given. */
  async timeline(
    attemptId: string,
    filters: TimelineFilters,
    page: { limit: number; after: { occurredAt: Date; id: string } | null },
  ): Promise<TimelineRow[]> {
    const after = page.after
      ? sql`and (e.occurred_at, e.id) > (${page.after.occurredAt}, ${page.after.id}::uuid)`
      : sql``;
    const { rows } = await sql<TimelineRow>`
      select ${TIMELINE_COLUMNS}
      from proctoring_events e ${TIMELINE_JOINS}
      where ${ExamMonitoringRepository.timelineWhere(attemptId, filters)} ${after}
      order by e.occurred_at, e.id
      limit ${page.limit}
    `.execute(this.db);
    return rows;
  }

  async timelineEvent(attemptId: string, eventId: string): Promise<TimelineRow | null> {
    const { rows } = await sql<TimelineRow>`
      select ${TIMELINE_COLUMNS}
      from proctoring_events e ${TIMELINE_JOINS}
      where e.attempt_id = ${attemptId} and e.id = ${eventId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  // --- retention --------------------------------------------------------------------------------

  /** Snapshots past retention whose image is still stored (oldest first). */
  async expiredImages(now: Date, limit: number) {
    const { rows } = await sql<{ id: string; storage_key: string }>`
      select id, storage_key from proctoring_snapshots
      where retention_until <= ${now} and purged_at is null
      order by retention_until limit ${limit}
    `.execute(this.db);
    return rows;
  }

  async markPurged(id: string, now: Date): Promise<void> {
    await sql`update proctoring_snapshots set purged_at = ${now} where id = ${id}`.execute(this.db);
  }

  /**
   * Deletes events past retention, a batch at a time; returns how many went. Must run inside a
   * transaction: it opens the log's append-only guard for that transaction only.
   */
  async deleteExpiredEvents(now: Date, limit: number): Promise<number> {
    await sql`select set_config('oes.proctoring_purge', 'on', true)`.execute(this.db);
    const result = await sql`
      delete from proctoring_events where id in (
        select id from proctoring_events where retention_until <= ${now} limit ${limit})
    `.execute(this.db);
    // Rule evaluations follow the same retention (migration 202612210001).
    const evaluations = await sql`
      delete from proctoring_rule_evaluations where id in (
        select id from proctoring_rule_evaluations where retention_until <= ${now} limit ${limit})
    `.execute(this.db);
    return Math.max(Number(result.numAffectedRows ?? 0), Number(evaluations.numAffectedRows ?? 0));
  }

  // --- integrity and the review queue (docs/proctoring-rules-api.md) ------------------------------

  /** How many events of each type the attempt has. */
  async eventTypeCounts(attemptId: string): Promise<Map<string, number>> {
    const { rows } = await sql<{ event_type: string; n: string }>`
      select event_type, count(*) as n from proctoring_events
      where attempt_id = ${attemptId} group by event_type
    `.execute(this.db);
    return new Map(rows.map((row) => [row.event_type, Number(row.n)]));
  }

  async ruleEvaluations(attemptId: string): Promise<RuleEvaluationRow[]> {
    const { rows } = await sql<RuleEvaluationRow>`
      select id, threshold_id, metric, event_type, threshold_value, observed_value, action,
             outcome, outcome_reason, message, triggering_event_id, score_after, rules_source,
             created_at
      from proctoring_rule_evaluations where attempt_id = ${attemptId}
      order by created_at, id
    `.execute(this.db);
    return rows;
  }

  /** Attempts flagged for review or paused, in the reviewer's organization (and school). */
  async reviewQueue(
    scope: { organizationId: string; schoolId: string | null },
    filter: 'FLAGGED' | 'PAUSED' | 'ALL',
    page: { limit: number; offset: number },
  ): Promise<{ rows: ReviewQueueRow[]; total: number }> {
    const condition =
      filter === 'PAUSED'
        ? sql`a.paused_at is not null and a.status = 'IN_PROGRESS'`
        : filter === 'FLAGGED'
          ? sql`a.proctoring_review_status = 'FLAGGED'`
          : sql`(a.proctoring_review_status = 'FLAGGED'
                 or (a.paused_at is not null and a.status = 'IN_PROGRESS'))`;
    const where = sql`a.organization_id = ${scope.organizationId}
      ${scope.schoolId ? sql`and a.school_id = ${scope.schoolId}` : sql``}
      and ${condition}`;
    const [{ rows }, count] = await Promise.all([
      sql<ReviewQueueRow>`
        select a.id, a.exam_id, e.title as exam_title, a.student_id,
               coalesce(sp.full_name, '') as student_name, a.status, a.started_at,
               a.integrity_score, a.proctoring_review_status, a.flagged_at, a.paused_at,
               a.pause_reason,
               (select count(*) from proctoring_rule_evaluations r
                 where r.attempt_id = a.id and r.outcome = 'APPLIED')::int as applied_actions
        from exam_attempts a
        join exams e on e.id = a.exam_id
        left join student_profiles sp on sp.user_id = a.student_id
        where ${where}
        order by a.paused_at desc nulls last, a.flagged_at desc nulls last, a.id
        limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ n: string }>`select count(*) as n from exam_attempts a where ${where}`.execute(this.db),
    ]);
    return { rows, total: Number(count.rows[0]?.n ?? 0) };
  }

  /**
   * Lifts a rule's pause: the deadline moves by the time spent paused, so the student gets back
   * exactly the time they had. Null when the attempt is not paused (or no longer running).
   */
  async resumePaused(
    attemptId: string,
    now: Date,
  ): Promise<{ pausedAt: Date; expiresAt: Date } | null> {
    const locked = await sql<{ paused_at: Date | null; status: string }>`
      select paused_at, status from exam_attempts where id = ${attemptId} for update
    `.execute(this.db);
    const current = locked.rows[0];
    if (!current?.paused_at || current.status !== 'IN_PROGRESS') return null;
    const { rows } = await sql<{ expires_at: Date }>`
      update exam_attempts set
        expires_at = expires_at + (greatest(${now}::timestamptz, paused_at) - paused_at),
        paused_at = null,
        pause_reason = null
      where id = ${attemptId}
      returning expires_at
    `.execute(this.db);
    const row = rows[0];
    return row ? { pausedAt: current.paused_at, expiresAt: row.expires_at } : null;
  }
}
