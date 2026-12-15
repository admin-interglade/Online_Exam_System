import { type Kysely, sql } from 'kysely';

import type { Database } from '../../database/schema.js';

import type { TimelineEventType } from './admin-support.rules.js';

/** Reads for the admin support lookup (docs/admin-support-api.md). Read-only, raw SQL. */

export interface StudentRow {
  user_id: string;
  organization_id: string;
  school_id: string | null;
  full_name: string;
  school_name: string | null;
  category_name: string | null;
}

export interface AttemptListRow {
  id: string;
  exam_id: string;
  exam_name: string;
  level_code: string;
  level_sequence: number;
  attempt_number: number;
  status: string;
  started_at: Date;
  submitted_at: Date | null;
}

export interface AttemptRow extends AttemptListRow {
  student_id: string;
  organization_id: string;
  school_id: string | null;
}

export interface TimelineRow {
  occurred_at: Date;
  id: string;
  type: TimelineEventType;
  status: string;
  correlation_id: string | null;
  request_id: string | null;
  service: string | null;
  source: string;
  metadata: Record<string, unknown> | null;
  total: string;
}

export interface TimelineFilter {
  readonly from: Date | null;
  readonly to: Date | null;
  readonly types: readonly TimelineEventType[] | null;
}

/** Hours around the attempt in which the student's sign-ins and sign-outs belong to it. */
const SESSION_WINDOW_BEFORE_HOURS = 12;
const SESSION_WINDOW_AFTER_HOURS = 6;

/** The proctoring event types that are session bookkeeping, not something a support user reads. */
const HIDDEN_PROCTOR_TYPES = ['SESSION_STARTED', 'SESSION_ENDED'] as const;

/** Audit actions of an attempt that add an event the tables above do not already show. */
const AUDIT_ACTIONS = [
  'exam-attempts.resume.refused',
  'exam-attempts.proctor-flagged',
  'exam-attempts.proctoring-rule-triggered',
  'exam-attempts.integrity-score-changed',
] as const;

export class AdminSupportRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async findStudent(studentId: string): Promise<StudentRow | undefined> {
    const result = await sql<StudentRow>`
      select sp.user_id, sp.organization_id, sp.school_id, sp.full_name,
             s.name as school_name, c.name as category_name
      from student_profiles sp
      left join schools s on s.id = sp.school_id
      left join student_categories c on c.id = sp.category_id
      where sp.user_id = ${studentId}
    `.execute(this.db);
    return result.rows[0];
  }

  /** The student's attempts, newest first; one more than `limit` is read to flag truncation. */
  async listAttempts(studentId: string, limit: number): Promise<AttemptListRow[]> {
    const result = await sql<AttemptListRow>`
      select a.id, a.exam_id, e.title as exam_name, l.code as level_code,
             l.sequence as level_sequence, a.attempt_number, a.status, a.started_at, a.submitted_at
      from exam_attempts a
      join exams e on e.id = a.exam_id
      join exam_levels l on l.id = e.exam_level_id
      where a.student_id = ${studentId}
      order by a.started_at desc, a.id
      limit ${limit + 1}
    `.execute(this.db);
    return result.rows;
  }

  async findAttempt(attemptId: string): Promise<AttemptRow | undefined> {
    const result = await sql<AttemptRow>`
      select a.id, a.exam_id, e.title as exam_name, l.code as level_code,
             l.sequence as level_sequence, a.attempt_number, a.status, a.started_at,
             a.submitted_at, a.student_id, a.organization_id, a.school_id
      from exam_attempts a
      join exams e on e.id = a.exam_id
      join exam_levels l on l.id = e.exam_level_id
      where a.id = ${attemptId}
    `.execute(this.db);
    return result.rows[0];
  }

  /**
   * One page of the attempt's events, oldest first. Every source is a branch of one `union all`
   * (indexed by attempt, student and time), the filters and the page are applied in SQL, and the
   * total comes from the same statement (`count(*) over ()`), so the full history is never
   * loaded.
   */
  async timelinePage(
    attemptId: string,
    filter: TimelineFilter,
    limit: number,
    offset: number,
  ): Promise<{ rows: TimelineRow[]; total: number }> {
    const from = filter.from;
    const to = filter.to;
    const types = filter.types ? [...filter.types] : null;
    const page = await sql<TimelineRow>`
      ${this.eventsCte(attemptId)}
      select occurred_at, id, type, status, correlation_id, request_id, service, source, metadata,
             count(*) over () as total
      from ev
      where (${from}::timestamptz is null or occurred_at >= ${from}::timestamptz)
        and (${to}::timestamptz is null or occurred_at <= ${to}::timestamptz)
        and (${types}::text[] is null or type = any(${types}::text[]))
      order by occurred_at asc, rank asc, id asc
      limit ${limit} offset ${offset}
    `.execute(this.db);
    if (page.rows.length > 0) return { rows: page.rows, total: Number(page.rows[0]?.total ?? 0) };
    // An empty page: the total is still needed for a page past the end.
    const count = await sql<{ total: string }>`
      ${this.eventsCte(attemptId)}
      select count(*) as total from ev
      where (${from}::timestamptz is null or occurred_at >= ${from}::timestamptz)
        and (${to}::timestamptz is null or occurred_at <= ${to}::timestamptz)
        and (${types}::text[] is null or type = any(${types}::text[]))
    `.execute(this.db);
    return { rows: [], total: Number(count.rows[0]?.total ?? 0) };
  }

  /**
   * `with a as (...), ev as (...)`: the attempt row and the union of its event sources. A source
   * a deployment does not have rows for contributes nothing. Metadata is built here from named
   * columns only (never `select *`, never a free-form JSON column), so a column added to a source
   * table later cannot leak into the support view.
   */
  private eventsCte(attemptId: string) {
    const hiddenProctor = [...HIDDEN_PROCTOR_TYPES];
    const auditActions = [...AUDIT_ACTIONS];
    return sql`
      with a as (
        select t.id, t.student_id, t.exam_id, t.attempt_number, t.started_at, t.submitted_at,
               t.started_at - make_interval(hours => ${SESSION_WINDOW_BEFORE_HOURS}) as win_from,
               coalesce(t.submitted_at, t.expires_at)
                 + make_interval(hours => ${SESSION_WINDOW_AFTER_HOURS}) as win_to
        from exam_attempts t where t.id = ${attemptId}
      ),
      ev as (
        -- sign-ins of the student around the attempt
        select le.created_at as occurred_at, 10 as rank, 'login:' || le.id::text as id,
               case when le.result = 'SUCCESS' then 'LOGIN_SUCCESS' else 'LOGIN_FAILED' end as type,
               case when le.result = 'SUCCESS' then 'SUCCESS' else 'FAILED' end as status,
               le.correlation_id::text as correlation_id, null::text as request_id,
               'oes-api'::text as service, 'AUTH'::text as source,
               jsonb_strip_nulls(jsonb_build_object(
                 'role', le.role, 'failureReason', le.failure_reason)) as metadata
        from login_events le, a
        where le.user_id = a.student_id and le.created_at >= a.win_from and le.created_at <= a.win_to
        union all
        -- sessions that ended (sign-out, expiry, replaced by a second device)
        select s.revoked_at, 15, 'session:' || s.id::text,
               case when s.revoked_reason = 'EXAM_SESSION_REPLACED' then 'SESSION_REPLACED'
                    else 'LOGOUT' end,
               case when s.revoked_reason in ('LOGOUT', 'ROTATED') then 'SUCCESS' else 'WARNING' end,
               null::text, null::text, 'oes-api', 'AUTH',
               jsonb_build_object('reason', s.revoked_reason)
        from auth_sessions s, a
        where s.user_id = a.student_id and s.revoked_at is not null
          and s.revoked_at >= a.win_from and s.revoked_at <= a.win_to
          and s.revoked_reason is distinct from 'ROTATED'
        union all
        -- the attempt itself
        select a.started_at, 20, 'attempt:' || a.id::text || ':started', 'EXAM_STARTED', 'SUCCESS',
               (select x.correlation_id::text from audit_events x
                 where x.resource_type = 'exam-attempt' and x.resource_id = a.id::text
                   and x.action = 'exam-attempts.started'
                 order by x.occurred_at limit 1),
               null::text, 'oes-api', 'RUNNER',
               jsonb_build_object('attemptNumber', a.attempt_number)
        from a
        union all
        select min(q.created_at), 25, 'attempt:' || a.id::text || ':paper', 'QUESTION_PAPER_LOADED',
               'SUCCESS', null::text, null::text, 'oes-api', 'RUNNER',
               jsonb_build_object('questionCount', count(*))
        from exam_attempt_questions q, a where q.attempt_id = a.id
        group by a.id
        union all
        -- one event per answered (or marked) question: its latest saved state, never its content
        select coalesce(aa.answered_at, aa.updated_at), 30,
               'answer:' || aa.id::text || ':' || aa.answer_version::text, 'ANSWER_SAVED', 'SUCCESS',
               null::text, null::text, 'oes-api', 'RUNNER',
               jsonb_build_object('questionNumber', q.position, 'version', aa.answer_version,
                 'markedForReview', aa.is_marked_for_review)
        from attempt_answers aa
        join exam_attempt_questions q on q.attempt_id = aa.attempt_id and q.question_id = aa.question_id,
        a
        where aa.attempt_id = a.id and (aa.answered_at is not null or aa.is_marked_for_review)
        union all
        -- system-check runs that failed or warned (the exam's, for this student, around the attempt)
        select sc.created_at, 35, 'syscheck:' || sc.id::text, 'SYSTEM_CHECK_FAILED',
               case when sc.overall_status = 'FAILED' then 'FAILED' else 'WARNING' end,
               null::text, null::text, 'oes-frontend', 'RUNNER',
               jsonb_build_object('overallStatus', sc.overall_status)
        from exam_system_checks sc, a
        where sc.student_id = a.student_id and sc.exam_id = a.exam_id
          and sc.overall_status in ('FAILED', 'WARNING')
          and sc.created_at >= a.win_from and sc.created_at <= a.win_to
        union all
        -- proctoring events (browser reports and server detections)
        select pe.occurred_at, 40, 'proctor:' || pe.id::text,
               case
                 when pe.event_type in ('NETWORK_DISCONNECTED', 'NETWORK_LOST') then 'NETWORK_DISCONNECTED'
                 when pe.event_type = 'NETWORK_RECONNECTED' then 'NETWORK_RECONNECTED'
                 when pe.event_type = 'EXAM_RESUMED' then 'EXAM_RESUMED'
                 when pe.event_type = 'FULLSCREEN_EXIT' then 'FULLSCREEN_EXITED'
                 when pe.event_type in ('CONCURRENT_SESSION_BLOCKED', 'CONCURRENT_SESSION_TERMINATED')
                   then 'SESSION_REPLACED'
                 when pe.severity in ('WARNING', 'CRITICAL') then 'PROCTOR_WARNING'
                 else 'PROCTOR_EVENT'
               end,
               case
                 when pe.event_type = 'NETWORK_RECONNECTED' then 'RECOVERED'
                 when pe.event_type in ('NETWORK_DISCONNECTED', 'NETWORK_LOST') then 'WARNING'
                 when pe.event_type = 'EXAM_RESUMED' then 'SUCCESS'
                 when pe.severity = 'CRITICAL' then 'FAILED'
                 when pe.severity = 'WARNING' then 'WARNING'
                 else 'SUCCESS'
               end,
               pe.correlation_id::text, null::text,
               case when pe.source = 'CLIENT' then 'oes-frontend' else 'oes-api' end,
               'PROCTORING',
               jsonb_strip_nulls(jsonb_build_object(
                 'eventType', pe.event_type, 'severity', pe.severity, 'confidence', pe.confidence,
                 'sectionPosition', pe.section_position, 'origin', pe.source))
        from proctoring_events pe, a
        where pe.attempt_id = a.id and pe.event_type <> all(${hiddenProctor}::text[])
        union all
        -- webcam snapshots: only their processing status, never the image or its storage key
        select ps.captured_at, 50, 'snapshot:' || ps.id::text,
               case when ps.analysis_status = 'FAILED' then 'SNAPSHOT_FAILED'
                    else 'SNAPSHOT_PROCESSED' end,
               case ps.analysis_status when 'ANALYZED' then 'SUCCESS' when 'FAILED' then 'FAILED'
                    else 'PENDING' end,
               null::text, null::text, 'oes-api', 'PROCTORING',
               jsonb_build_object('trigger', ps.capture_trigger, 'analysisStatus', ps.analysis_status)
        from proctoring_snapshots ps, a where ps.attempt_id = a.id
        union all
        -- the final submission
        select s.submitted_at, 60, 'submission:' || s.id::text,
               case s.submission_type when 'MANUAL' then 'SUBMITTED_MANUAL'
                    when 'TIMEOUT' then 'SUBMITTED_TIMEOUT' else 'SUBMITTED_FORCED' end,
               'SUCCESS',
               (select x.correlation_id::text from audit_events x
                 where x.resource_type = 'exam-attempt' and x.resource_id = a.id::text
                   and x.action = 'exam-attempts.submit.' || case s.submission_type
                     when 'MANUAL' then 'manual' when 'TIMEOUT' then 'timeout'
                     else 'proctor-forced' end
                 order by x.occurred_at limit 1),
               null::text,
               case s.submission_type when 'TIMEOUT' then 'oes-worker' else 'oes-api' end,
               'SUBMISSION',
               jsonb_build_object('answered', s.answered_count, 'unanswered', s.unanswered_count,
                 'markedForReview', s.marked_count)
        from exam_submissions s, a where s.attempt_id = a.id
        union all
        -- evaluation jobs: queued, then completed or failed
        select j.created_at, 70, 'eval:' || j.id::text || ':queued', 'EVALUATION_QUEUED', 'PENDING',
               null::text, null::text, 'oes-api', 'EVALUATION',
               jsonb_build_object('kind', j.kind, 'answerKeyVersion', j.answer_key_version)
        from exam_evaluation_jobs j, a where j.attempt_id = a.id
        union all
        select j.completed_at, 71, 'eval:' || j.id::text || ':completed', 'EVALUATION_COMPLETED',
               'SUCCESS', null::text, null::text, 'oes-worker', 'EVALUATION',
               jsonb_build_object('kind', j.kind, 'answerKeyVersion', j.answer_key_version,
                 'attempts', j.attempts)
        from exam_evaluation_jobs j, a
        where j.attempt_id = a.id and j.status = 'COMPLETED' and j.completed_at is not null
        union all
        select coalesce(j.last_attempt_at, j.completed_at, j.created_at), 72,
               'eval:' || j.id::text || ':failed', 'EVALUATION_FAILED', 'FAILED',
               null::text, null::text, 'oes-worker', 'EVALUATION',
               jsonb_strip_nulls(jsonb_build_object('kind', j.kind,
                 'answerKeyVersion', j.answer_key_version, 'attempts', j.attempts,
                 'errorCode', j.last_error_code))
        from exam_evaluation_jobs j, a where j.attempt_id = a.id and j.status = 'FAILED'
        union all
        -- the published result of the attempt
        select r.published_at, 80, 'result:' || r.id::text, 'RESULT_PUBLISHED', 'SUCCESS',
               null::text, null::text, 'oes-api', 'RESULTS',
               jsonb_build_object('outcome', r.outcome)
        from results r, a
        where r.attempt_id = a.id and r.status = 'PUBLISHED' and r.published_at is not null
        union all
        -- audit records of the attempt that no table above shows
        select x.occurred_at, 90, 'audit:' || x.id::text,
               case x.action
                 when 'exam-attempts.resume.refused' then 'EXAM_RESUMED'
                 when 'exam-attempts.integrity-score-changed' then 'PROCTOR_EVENT'
                 else 'PROCTOR_WARNING' end,
               case x.action when 'exam-attempts.resume.refused' then 'FAILED'
                    when 'exam-attempts.integrity-score-changed' then 'SUCCESS'
                    else 'WARNING' end,
               x.correlation_id::text, null::text, 'oes-api', 'AUDIT',
               jsonb_build_object('action', x.action)
        from audit_events x, a
        where x.resource_type = 'exam-attempt' and x.resource_id = a.id::text
          and x.action = any(${auditActions}::text[])
      )
    `;
  }
}
