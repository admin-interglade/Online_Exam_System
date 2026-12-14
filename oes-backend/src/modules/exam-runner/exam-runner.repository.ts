import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';
import { getRequestContext } from '../../observability/request-context.js';

import type {
  RecordedEventType,
  ServerEventType,
  StoredAnswer,
  StoredAnswerState,
} from './exam-runner.rules.js';
import { DETECTION_EVENT_TYPES, SERVER_EVENT_TYPES, VIOLATION_TYPES } from './exam-runner.rules.js';
import type { SubmissionType } from './exam-runner.tables.js';

export interface AttemptRow {
  id: string;
  status: string;
  started_at: Date;
  expires_at: Date;
  submitted_at: Date | null;
  submission_type: string | null;
  current_section_position: number;
  resume_count: number;
  max_resumes: number | null;
  resume_policy: Record<string, unknown> | null;
  active_session_id: string | null;
  proctoring_policy: Record<string, unknown> | null;
<<<<<<< Updated upstream
  /** Single exam session: the policy captured at start (null for older attempts). */
  concurrent_session_policy: string | null;
=======
  /** The template's violation rules captured at start (docs/proctoring-rules-api.md). */
  violation_rules: Record<string, unknown> | null;
  /** 0 to 100, as numeric text. */
  integrity_score: string;
  proctoring_review_status: 'NONE' | 'FLAGGED';
  /** Set while a proctoring rule holds the attempt paused (the deadline is then frozen). */
  paused_at: Date | null;
  pause_reason: string | null;
>>>>>>> Stashed changes
  /** The rules captured at start (docs/level-eligibility-api.md); null for older attempts. */
  rules_snapshot: Record<string, unknown> | null;
  student_id: string;
  exam_id: string;
  organization_id: string;
  school_id: string | null;
  exam_title: string;
  proctoring_enabled: boolean;
  template_version_id: string | null;
  pass_marks: string | null;
  total_marks: string;
  level_code: string;
  level_name: string;
  student_name: string;
  /** The attempt's paper snapshot (docs/caching.md); null for attempts started before it. */
  paper_snapshot_id: string | null;
  paper_version: number | null;
  paper_scope: 'COMMON' | 'STUDENT' | null;
}

export interface SubmissionRow {
  id: string;
  attempt_id: string;
  submission_type: SubmissionType;
  submitted_at: Date;
  receipt_number: string;
  actor_type: 'STUDENT' | 'SYSTEM' | 'PROCTOR';
  answered_count: number;
  unanswered_count: number;
  marked_count: number;
  generated_at: Date;
}

export interface QuestionRow {
  question_id: string;
  position: number;
  section_position: number;
  section_name: string;
  visited_at: Date | null;
  marks: string;
  negative_marks: string;
  type: string;
  stem: string;
  selected_option_ids: string[] | null;
  answer_text: string | null;
  numeric_answer: string | null;
  is_marked_for_review: boolean | null;
  answered_at: Date | null;
  answer_version: number | null;
  client_version: number | null;
}

export interface SessionRow {
  session_id: string;
  status: 'ACTIVE' | 'ENDED' | 'REPLACED';
  last_heartbeat_at: Date;
  /** The sign-in behind the session (single exam session); null for older rows. */
  auth_session_id: string | null;
  device_fingerprint: string | null;
}

/** Data access of the exam runner. Every read is scoped by the attempt (and its owner). */
export class ExamRunnerRepository {
  constructor(private readonly db: DbExecutor) {}

  /** The executor this repository runs on (so a caller can join its transaction). */
  get executor(): DbExecutor {
    return this.db;
  }

  /** The student's own attempt with what the pages show; `lock` takes a row lock on the attempt. */
  async findOwned(
    attemptId: string,
    studentId: string,
    lock = false,
  ): Promise<AttemptRow | undefined> {
    let query = this.db
      .selectFrom('exam_attempts as a')
      .innerJoin('exams as e', 'e.id', 'a.exam_id')
      .innerJoin('exam_levels as l', 'l.id', 'e.exam_level_id')
      .innerJoin('student_profiles as sp', 'sp.user_id', 'a.student_id')
      .leftJoin('exam_paper_snapshots as ps', 'ps.id', 'a.paper_snapshot_id')
      .select([
        'a.id',
        'a.status',
        'a.started_at',
        // While paused the deadline moves with the clock: the time left stays frozen.
        sql<Date>`case when a.paused_at is null then a.expires_at
          else a.expires_at + (greatest(now(), a.paused_at) - a.paused_at) end`.as('expires_at'),
        'a.submitted_at',
        'a.submission_type',
        'a.current_section_position',
        'a.resume_count',
        'a.max_resumes',
        'a.resume_policy',
        'a.active_session_id',
        'a.proctoring_policy',
<<<<<<< Updated upstream
        'a.concurrent_session_policy',
=======
        'a.violation_rules',
        'a.integrity_score',
        'a.proctoring_review_status',
        'a.paused_at',
        'a.pause_reason',
>>>>>>> Stashed changes
        'a.rules_snapshot',
        'a.student_id',
        'a.exam_id',
        'a.organization_id',
        'a.school_id',
        'e.title as exam_title',
        'e.proctoring_enabled',
        'e.template_version_id',
        'e.pass_marks',
        'e.total_marks',
        'l.code as level_code',
        'l.name as level_name',
        'sp.full_name as student_name',
        'a.paper_snapshot_id',
        'ps.paper_version',
        'ps.scope as paper_scope',
      ])
      .where('a.id', '=', attemptId)
      .where('a.student_id', '=', studentId);
    if (lock) query = query.forUpdate('a');
    const row = await query.executeTakeFirst();
    return row;
  }

  /**
   * Any attempt by id (no owner filter), locked: the finalization flow runs for the student, the
   * timeout worker and a proctor alike. Callers authorize before using it.
   */
  async findForFinalize(attemptId: string): Promise<AttemptRow | undefined> {
    const row = await this.db
      .selectFrom('exam_attempts as a')
      .select('a.student_id')
      .where('a.id', '=', attemptId)
      .executeTakeFirst();
    if (!row) return undefined;
    return this.findOwned(attemptId, row.student_id, true);
  }

  async navigationMode(versionId: string | null): Promise<'FREE' | 'SEQUENTIAL'> {
    if (!versionId) return 'FREE';
    const row = await this.db
      .selectFrom('exam_template_versions')
      .select('navigation_mode')
      .where('id', '=', versionId)
      .executeTakeFirst();
    return row?.navigation_mode === 'LOCKED_SEQUENTIAL' ? 'SEQUENTIAL' : 'FREE';
  }

  /** The attempt's questions in order, each with the student's saved answer (if any). */
  async questions(attemptId: string, questionId?: string): Promise<QuestionRow[]> {
    const result = await sql<QuestionRow>`
      select q.question_id, q.position, q.section_position, q.section_name, q.visited_at,
             q.marks, q.negative_marks, qu.type, qu.stem,
             a.selected_option_ids, a.answer_text, a.numeric_answer, a.is_marked_for_review,
             a.answered_at, a.answer_version, a.client_version
      from exam_attempt_questions q
      join questions qu on qu.id = q.question_id
      left join attempt_answers a
        on a.attempt_id = q.attempt_id and a.question_id = q.question_id
      where q.attempt_id = ${attemptId}
        ${questionId ? sql`and q.question_id = ${questionId}` : sql``}
      order by q.position
    `.execute(this.db);
    return result.rows;
  }

  /**
   * The attempt's per-question state (order, section, visit, saved answer) without question
   * content: with a paper snapshot the content comes from the cache or the snapshot instead.
   */
  async questionStates(attemptId: string): Promise<Omit<QuestionRow, 'type' | 'stem'>[]> {
    const result = await sql<Omit<QuestionRow, 'type' | 'stem'>>`
      select q.question_id, q.position, q.section_position, q.section_name, q.visited_at,
             q.marks, q.negative_marks,
             a.selected_option_ids, a.answer_text, a.numeric_answer, a.is_marked_for_review,
             a.answered_at, a.answer_version, a.client_version
      from exam_attempt_questions q
      left join attempt_answers a
        on a.attempt_id = q.attempt_id and a.question_id = q.question_id
      where q.attempt_id = ${attemptId}
      order by q.position
    `.execute(this.db);
    return result.rows;
  }

  /** Options without the correctness flag: this is what a student may see. */
  async options(questionIds: readonly string[]) {
    if (questionIds.length === 0) return [];
    return this.db
      .selectFrom('question_options')
      .select(['id', 'question_id', 'position', 'label'])
      .where('question_id', 'in', questionIds)
      .orderBy('position')
      .execute();
  }

  async markVisited(attemptId: string, questionId: string, now: Date): Promise<void> {
    await this.db
      .updateTable('exam_attempt_questions')
      .set({ visited_at: sql`coalesce(visited_at, ${now})` })
      .where('attempt_id', '=', attemptId)
      .where('question_id', '=', questionId)
      .execute();
  }

  async touch(attemptId: string, now: Date): Promise<void> {
    await this.db
      .updateTable('exam_attempts')
      .set({ last_activity_at: now })
      .where('id', '=', attemptId)
      .execute();
  }

  async setCurrentSection(attemptId: string, position: number): Promise<void> {
    await this.db
      .updateTable('exam_attempts')
      .set({ current_section_position: position })
      .where('id', '=', attemptId)
      .execute();
  }

  /** The stored answer state of one question (undefined while no row exists). */
  async answerState(attemptId: string, questionId: string): Promise<StoredAnswerState | undefined> {
    const result = await sql<{
      answer_version: number;
      client_version: number | null;
      selected_option_ids: string[] | null;
      answer_text: string | null;
      answered_at: Date | null;
      updated_at: Date;
    }>`
      select answer_version, client_version, selected_option_ids, answer_text, answered_at,
             updated_at
      from attempt_answers where attempt_id = ${attemptId} and question_id = ${questionId}
    `.execute(this.db);
    const row = result.rows[0];
    if (!row) return undefined;
    return {
      answerVersion: row.answer_version,
      clientVersion: row.client_version,
      optionIds: row.selected_option_ids,
      text: row.answer_text,
      answered: row.answered_at !== null,
      updatedAt: row.updated_at,
    };
  }

  /**
   * One row per (attempt, question): saving again replaces the answer; `null` clears it. Every
   * accepted change raises the server version; the highest client version is kept.
   */
  async saveAnswer(
    attemptId: string,
    questionId: string,
    answer: StoredAnswer | null,
    now: Date,
    clientVersion: number | null,
  ): Promise<{ serverVersion: number; clientVersion: number; savedAt: Date }> {
    const optionIds = answer?.optionIds ?? null;
    const result = await sql<{
      answer_version: number;
      client_version: number | null;
      updated_at: Date;
    }>`
      insert into attempt_answers
        (attempt_id, question_id, selected_option_ids, answer_text, numeric_answer, answered_at,
         answer_version, client_version)
      values (${attemptId}, ${questionId}, ${optionIds}::uuid[], ${answer?.text ?? null},
              ${answer?.numeric ?? null}, ${answer ? now : null}, 1, ${clientVersion}::integer)
      on conflict (attempt_id, question_id) do update set
        selected_option_ids = excluded.selected_option_ids,
        answer_text = excluded.answer_text,
        numeric_answer = excluded.numeric_answer,
        answered_at = excluded.answered_at,
        answer_version = attempt_answers.answer_version + 1,
        client_version = coalesce(excluded.client_version, attempt_answers.client_version)
      returning answer_version, client_version, updated_at
    `.execute(this.db);
    const row = result.rows[0];
    if (!row) throw new Error('answer not saved');
    return {
      serverVersion: row.answer_version,
      clientVersion: row.client_version ?? 0,
      savedAt: row.updated_at,
    };
  }

  async saveReview(attemptId: string, questionId: string, marked: boolean): Promise<void> {
    await sql`
      insert into attempt_answers (attempt_id, question_id, is_marked_for_review)
      values (${attemptId}, ${questionId}, ${marked})
      on conflict (attempt_id, question_id) do update set is_marked_for_review = excluded.is_marked_for_review
    `.execute(this.db);
  }

  // --- finalizing -----------------------------------------------------------------------------

  async finalizeAttempt(
    attemptId: string,
    values: {
      status: 'SUBMITTED' | 'AUTO_SUBMITTED' | 'FORCED_SUBMITTED';
      submittedAt: Date;
      type: SubmissionType;
      forced?: { reason: string; by: string | null; at: Date };
    },
  ): Promise<void> {
    await this.db
      .updateTable('exam_attempts')
      .set({
        status: values.status,
        submitted_at: values.submittedAt,
        submission_type: values.type,
        last_activity_at: values.submittedAt,
        ...(values.forced
          ? {
              forced_reason: values.forced.reason.slice(0, 500),
              forced_by: values.forced.by,
              forced_at: values.forced.at,
            }
          : {}),
      })
      .where('id', '=', attemptId)
      .where('status', '=', 'IN_PROGRESS')
      .execute();
    await sql`
      update exam_attempt_sessions set status = 'ENDED', ended_at = ${values.submittedAt}
      where attempt_id = ${attemptId} and status = 'ACTIVE'
    `.execute(this.db);
  }

  // --- submissions ---------------------------------------------------------------------------

  /** The final submission of an attempt with its receipt, or undefined while it has none. */
  async submissionOf(attemptId: string): Promise<SubmissionRow | undefined> {
    const result = await sql<SubmissionRow>`
      select s.id, s.attempt_id, s.submission_type, s.submitted_at, s.receipt_number, s.actor_type,
             s.answered_count, s.unanswered_count, s.marked_count, r.generated_at
      from exam_submissions s
      join exam_submission_receipts r on r.submission_id = s.id
      where s.attempt_id = ${attemptId}
    `.execute(this.db);
    return result.rows[0];
  }

  /**
   * Inserts the one submission of an attempt and its receipt (the receipt number comes from a
   * database sequence). Returns undefined when the attempt already has one (nothing is written).
   */
  async insertSubmission(values: {
    organizationId: string;
    attemptId: string;
    studentId: string;
    type: SubmissionType;
    submittedAt: Date;
    actorType: 'STUDENT' | 'SYSTEM' | 'PROCTOR';
    actorId: string | null;
    reason: string | null;
    answered: number;
    unanswered: number;
    marked: number;
  }): Promise<SubmissionRow | undefined> {
    const inserted = await sql<{ id: string; receipt_number: string }>`
      insert into exam_submissions
        (organization_id, attempt_id, student_id, submission_type, submitted_at, receipt_number,
         actor_type, actor_id, reason, answered_count, unanswered_count, marked_count)
      values (${values.organizationId}, ${values.attemptId}, ${values.studentId}, ${values.type},
              ${values.submittedAt},
              'REC-' || to_char(${values.submittedAt}::timestamptz at time zone 'UTC', 'YYYY') || '-'
                || lpad(nextval('exam_receipt_number_seq')::text, 6, '0'),
              ${values.actorType}, ${values.actorId}, ${values.reason?.slice(0, 500) ?? null},
              ${values.answered}, ${values.unanswered}, ${values.marked})
      on conflict (attempt_id) do nothing
      returning id, receipt_number
    `.execute(this.db);
    const row = inserted.rows[0];
    if (!row) return undefined;
    await sql`
      insert into exam_submission_receipts (submission_id, receipt_number)
      values (${row.id}, ${row.receipt_number})
    `.execute(this.db);
    return this.submissionOf(values.attemptId);
  }

  /** The publication status of the attempt's result (undefined while it has none). */
  async resultStatus(
    attemptId: string,
  ): Promise<'PROVISIONAL' | 'PUBLISHED' | 'WITHHELD' | undefined> {
    const result = await sql<{ status: 'PROVISIONAL' | 'PUBLISHED' | 'WITHHELD' }>`
      select status from results where attempt_id = ${attemptId}
    `.execute(this.db);
    return result.rows[0]?.status;
  }

  async findIdempotency(key: string) {
    return this.db
      .selectFrom('exam_submission_idempotency')
      .select(['attempt_id', 'submission_id', 'request_type', 'response_payload'])
      .where('idempotency_key', '=', key)
      .executeTakeFirst();
  }

  async insertIdempotency(values: {
    key: string;
    attemptId: string;
    submissionId: string;
    requestType: 'SUBMIT' | 'FORCE_SUBMIT';
    payload: unknown;
  }): Promise<void> {
    await this.db
      .insertInto('exam_submission_idempotency')
      .values({
        idempotency_key: values.key,
        attempt_id: values.attemptId,
        submission_id: values.submissionId,
        request_type: values.requestType,
        response_payload: JSON.stringify(values.payload),
      })
      .onConflict((conflict) => conflict.column('idempotency_key').doNothing())
      .execute();
  }

  /** The student's name and email for the receipt email. */
  async recipientOf(studentId: string) {
    return this.db
      .selectFrom('users as u')
      .innerJoin('student_profiles as sp', 'sp.user_id', 'u.id')
      .select(['u.email', 'sp.full_name'])
      .where('u.id', '=', studentId)
      .executeTakeFirst();
  }

  /** Attempts whose deadline passed, oldest first (a plain read; each is claimed on its own). */
  async expiredAttemptIds(now: Date, limit: number): Promise<string[]> {
    const rows = await this.db
      .selectFrom('exam_attempts')
      .select('id')
      .where('status', '=', 'IN_PROGRESS')
      .where('expires_at', '<=', now)
      // A paused attempt's time is frozen: it expires only after a reviewer resumes it.
      .where('paused_at', 'is', null)
      .orderBy('expires_at')
      .limit(limit)
      .execute();
    return rows.map((row) => row.id);
  }

  /**
   * Claims one expired attempt for this transaction: locks it, or reports false when another
   * worker holds it (skip locked) or it is no longer running/expired.
   */
  async claimExpired(attemptId: string, now: Date): Promise<boolean> {
    const row = await this.db
      .selectFrom('exam_attempts')
      .select('id')
      .where('id', '=', attemptId)
      .where('status', '=', 'IN_PROGRESS')
      .where('expires_at', '<=', now)
      .where('paused_at', 'is', null)
      .forUpdate()
      .skipLocked()
      .executeTakeFirst();
    return row !== undefined;
  }

  // --- proctoring -----------------------------------------------------------------------------

  /**
   * How many events the attempt has, how many are violations (the server's own count, never the
   * browser's) and how many were flagged CRITICAL.
   */
  async proctorCounts(
    attemptId: string,
    /** The types that count as violations under the attempt's rules (`violationTypesOf`). */
    violationTypes: readonly string[] = VIOLATION_TYPES,
  ): Promise<{ total: number; violations: number; critical: number }> {
    const result = await sql<{ total: string; violations: string; critical: string }>`
      select count(*) as total,
             count(*) filter (
               where event_type = any(${[...violationTypes]}::text[])
             ) as violations,
             count(*) filter (where severity = 'CRITICAL') as critical
      from proctoring_events where attempt_id = ${attemptId}
    `.execute(this.db);
    const row = result.rows[0];
    return {
      total: Number(row?.total ?? 0),
      violations: Number(row?.violations ?? 0),
      critical: Number(row?.critical ?? 0),
    };
  }

  /** How many events of each type the attempt has (the rule engine starts from these). */
  async eventTypeCounts(attemptId: string): Promise<Map<string, number>> {
    const result = await sql<{ event_type: string; n: string }>`
      select event_type, count(*) as n from proctoring_events
      where attempt_id = ${attemptId} group by event_type
    `.execute(this.db);
    return new Map(result.rows.map((row) => [row.event_type, Number(row.n)]));
  }

  /** The thresholds already evaluated for the attempt (each fires at most once). */
  async firedThresholds(attemptId: string): Promise<Set<string>> {
    const result = await sql<{ threshold_id: string }>`
      select threshold_id from proctoring_rule_evaluations where attempt_id = ${attemptId}
    `.execute(this.db);
    return new Set(result.rows.map((row) => row.threshold_id));
  }

  /**
   * Records one threshold evaluation. The unique (attempt, threshold) key makes a replay a no-op:
   * false when the threshold had already been evaluated.
   */
  async insertRuleEvaluation(values: {
    organizationId: string;
    attemptId: string;
    thresholdId: string;
    metric: string;
    eventType: string | null;
    thresholdValue: number;
    observedValue: number;
    action: string;
    outcome: 'APPLIED' | 'SKIPPED';
    outcomeReason: string | null;
    message: string | null;
    triggeringEventId: string | null;
    scoreAfter: number;
    rulesSource: string;
    retentionUntil: Date;
  }): Promise<boolean> {
    const result = await sql<{ id: string }>`
      insert into proctoring_rule_evaluations
        (organization_id, attempt_id, threshold_id, metric, event_type, threshold_value,
         observed_value, action, outcome, outcome_reason, message, triggering_event_id,
         score_after, rules_source, retention_until)
      values (${values.organizationId}, ${values.attemptId}, ${values.thresholdId},
              ${values.metric}, ${values.eventType}, ${values.thresholdValue},
              ${values.observedValue}, ${values.action}, ${values.outcome},
              ${values.outcomeReason}, ${values.message}, ${values.triggeringEventId},
              ${values.scoreAfter}, ${values.rulesSource}, ${values.retentionUntil})
      on conflict (attempt_id, threshold_id) do nothing
      returning id
    `.execute(this.db);
    return result.rows.length > 0;
  }

  /** Writes the attempt's integrity state after an evaluation (under the attempt's lock). */
  async updateIntegrity(
    attemptId: string,
    values: { score: number; flaggedAt?: Date | null; pause?: { at: Date; reason: string } | null },
  ): Promise<void> {
    await sql`
      update exam_attempts set
        integrity_score = ${values.score},
        proctoring_review_status = ${values.flaggedAt ? 'FLAGGED' : sql`proctoring_review_status`},
        flagged_at = ${values.flaggedAt ? sql`coalesce(flagged_at, ${values.flaggedAt})` : sql`flagged_at`},
        paused_at = ${values.pause ? sql`coalesce(paused_at, ${values.pause.at})` : sql`paused_at`},
        pause_reason = ${values.pause ? values.pause.reason.slice(0, 200) : sql`pause_reason`},
        pause_count = pause_count + ${values.pause ? 1 : 0}
      where id = ${attemptId}
    `.execute(this.db);
  }

  /** The latest disconnect/reconnect event of the attempt (the outage dedup reads it). */
  async latestNetworkEvent(
    attemptId: string,
  ): Promise<'NETWORK_DISCONNECTED' | 'NETWORK_RECONNECTED' | null> {
    const result = await sql<{ event_type: 'NETWORK_DISCONNECTED' | 'NETWORK_RECONNECTED' }>`
      select event_type from proctoring_events
      where attempt_id = ${attemptId}
        and event_type in ('NETWORK_DISCONNECTED', 'NETWORK_RECONNECTED')
      order by created_at desc, occurred_at desc
      limit 1
    `.execute(this.db);
    return result.rows[0]?.event_type ?? null;
  }

  /** The browser event ids of the attempt already stored, among `ids`, with their severity. */
  async knownClientEvents(
    attemptId: string,
    ids: readonly string[],
  ): Promise<Map<string, 'INFO' | 'WARNING' | 'CRITICAL'>> {
    if (ids.length === 0) return new Map();
    const result = await sql<{
      client_event_id: string;
      severity: 'INFO' | 'WARNING' | 'CRITICAL';
    }>`
      select client_event_id, severity from proctoring_events
      where attempt_id = ${attemptId} and client_event_id = any(${[...ids]}::text[])
    `.execute(this.db);
    return new Map(result.rows.map((row) => [row.client_event_id, row.severity]));
  }

  /**
   * The questions of the attempt among `ids`, with their section position (an id the attempt does
   * not have is left out: the event keeps no question rather than a wrong one).
   */
  async attemptQuestionSections(
    attemptId: string,
    ids: readonly string[],
  ): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const result = await sql<{ question_id: string; section_position: number }>`
      select question_id, section_position from exam_attempt_questions
      where attempt_id = ${attemptId} and question_id = any(${[...ids]}::uuid[])
    `.execute(this.db);
    return new Map(result.rows.map((row) => [row.question_id, row.section_position]));
  }

  /** How many sections the attempt has. */
  async sectionCount(attemptId: string): Promise<number> {
    const result = await sql<{ n: number | null }>`
      select max(section_position) as n from exam_attempt_questions where attempt_id = ${attemptId}
    `.execute(this.db);
    return result.rows[0]?.n ?? 0;
  }

  /** The stored event with this browser event id, if the attempt already has it (a retry). */
  async proctorEventByClientId(
    attemptId: string,
    clientEventId: string,
  ): Promise<{ event_type: string; severity: 'INFO' | 'WARNING' | 'CRITICAL' } | null> {
    const result = await sql<{ event_type: string; severity: 'INFO' | 'WARNING' | 'CRITICAL' }>`
      select event_type, severity from proctoring_events
      where attempt_id = ${attemptId} and client_event_id = ${clientEventId}
    `.execute(this.db);
    return result.rows[0] ?? null;
  }

  async insertProctorEvent(values: {
    organizationId: string;
    attemptId: string;
    type: RecordedEventType | ServerEventType;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    occurredAt: Date;
    details: Record<string, string | number | boolean>;
    retentionUntil: Date;
    sessionId: string | null;
    clientEventId?: string | null;
    clientOccurredAt?: Date | null;
    snapshotId?: string | null;
    confidence?: number | null;
    questionId?: string | null;
    sectionPosition?: number | null;
    /** The browser's snapshot id taken for this event (matched to the upload when it arrives). */
    clientSnapshotRef?: string | null;
    /** Browser and device details the client gave (bounded by the request schema). */
    device?: Record<string, string | number | boolean> | null;
    /** The rule weight the event took off the integrity score, and the score after it. */
    weight?: number | null;
    scoreAfter?: number | null;
  }): Promise<string> {
    // The request that brought the event: its IP, user agent and correlation id.
    const origin = getRequestContext();
    const ip = origin?.ip && origin.ip !== 'unknown' ? origin.ip.slice(0, 64) : null;
    const server = (
      [...DETECTION_EVENT_TYPES, ...SERVER_EVENT_TYPES] as readonly string[]
    ).includes(values.type);
    const result = await sql<{ id: string }>`
      insert into proctoring_events
        (organization_id, attempt_id, student_id, event_type, severity, occurred_at, details,
         retention_until, session_id, client_event_id, client_occurred_at, snapshot_id, confidence,
         question_id, section_position, client_snapshot_ref, source, client_ip, user_agent,
         correlation_id, device, weight, score_after)
      values (${values.organizationId}, ${values.attemptId},
              (select student_id from exam_attempts where id = ${values.attemptId}),
              ${values.type}, ${values.severity},
              ${values.occurredAt}, ${JSON.stringify(values.details)}::jsonb, ${values.retentionUntil},
              ${values.sessionId}, ${values.clientEventId ?? null}, ${values.clientOccurredAt ?? null},
              ${values.snapshotId ?? null}, ${values.confidence ?? null},
              ${values.questionId ?? null}, ${values.sectionPosition ?? null},
              ${values.clientSnapshotRef ?? null}, ${server ? 'SERVER' : 'CLIENT'}, ${ip},
              ${origin?.userAgent?.slice(0, 512) ?? null}, ${origin?.correlationId.slice(0, 128) ?? null},
              ${JSON.stringify(values.device ?? {})}::jsonb, ${values.weight ?? null},
              ${values.scoreAfter ?? null})
      returning id
    `.execute(this.db);
    const id = result.rows[0]?.id;
    if (!id) throw new Error('proctoring event not stored');
    return id;
  }

  // --- sessions and resume ------------------------------------------------------------------------

  async sessionsOf(attemptId: string): Promise<SessionRow[]> {
    const result = await sql<SessionRow>`
      select session_id, status, last_heartbeat_at, auth_session_id, device_fingerprint
      from exam_attempt_sessions where attempt_id = ${attemptId}
    `.execute(this.db);
    return result.rows;
  }

  async insertSession(values: {
    attemptId: string;
    studentId: string;
    sessionId: string;
    now: Date;
    ip: string | null;
    userAgent: string | null;
    fingerprint: string | null;
    authSessionId: string | null;
  }): Promise<void> {
    // An id used before (a replaced tab taking its window back) becomes the active one again.
    await sql`
      insert into exam_attempt_sessions
        (attempt_id, student_id, session_id, status, started_at, last_heartbeat_at, ip, user_agent,
         device_fingerprint, auth_session_id)
      values (${values.attemptId}, ${values.studentId}, ${values.sessionId}, 'ACTIVE', ${values.now},
              ${values.now}, ${values.ip}, ${values.userAgent?.slice(0, 512) ?? null},
              ${values.fingerprint}, ${values.authSessionId})
      on conflict (attempt_id, session_id) do update set
        status = 'ACTIVE', ended_at = null, last_heartbeat_at = excluded.last_heartbeat_at,
        ip = excluded.ip, user_agent = excluded.user_agent,
        device_fingerprint = excluded.device_fingerprint,
        auth_session_id = excluded.auth_session_id
    `.execute(this.db);
  }

  async endSession(
    attemptId: string,
    sessionId: string,
    status: 'ENDED' | 'REPLACED',
    now: Date,
  ): Promise<void> {
    await sql`
      update exam_attempt_sessions set status = ${status}, ended_at = ${now}
      where attempt_id = ${attemptId} and session_id = ${sessionId} and status = 'ACTIVE'
    `.execute(this.db);
  }

  /**
   * Signs the student out everywhere but in the sign-in that took the exam over (single exam
   * session, TERMINATE_PREVIOUS). Returns how many sign-ins were ended.
   */
  async revokeOtherSignIns(
    studentId: string,
    exceptAuthSessionId: string,
    now: Date,
  ): Promise<number> {
    const result = await sql`
      update auth_sessions set revoked_at = ${now}, revoked_reason = 'EXAM_SESSION_REPLACED'
      where user_id = ${studentId} and revoked_at is null and id <> ${exceptAuthSessionId}
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }

  async heartbeat(attemptId: string, sessionId: string, now: Date): Promise<void> {
    await sql`
      update exam_attempt_sessions set last_heartbeat_at = ${now}
      where attempt_id = ${attemptId} and session_id = ${sessionId} and status = 'ACTIVE'
    `.execute(this.db);
  }

  async setResumeState(
    attemptId: string,
    values: { resumeCount?: number; lastResumedAt?: Date; activeSessionId: string; now: Date },
  ): Promise<void> {
    await this.db
      .updateTable('exam_attempts')
      .set({
        active_session_id: values.activeSessionId,
        last_activity_at: values.now,
        ...(values.resumeCount === undefined ? {} : { resume_count: values.resumeCount }),
        ...(values.lastResumedAt === undefined ? {} : { last_resumed_at: values.lastResumedAt }),
      })
      .where('id', '=', attemptId)
      .execute();
  }

  async lastSavedAt(attemptId: string): Promise<Date | null> {
    const result = await sql<{ saved: Date | null }>`
      select max(updated_at) as saved from attempt_answers where attempt_id = ${attemptId}
    `.execute(this.db);
    return result.rows[0]?.saved ?? null;
  }
}
