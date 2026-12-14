import { type Kysely, sql } from 'kysely';

import type { Database } from '../../database/schema.js';
import type { DbExecutor } from '../../database/transaction.js';
import type { ScoringConfig } from '../system-settings/index.js';

import type {
  AttemptScore,
  JobKind,
  QualificationStatus,
  QuestionInput,
  RankRow,
} from './exam-evaluation.rules.js';

type Db = DbExecutor | Kysely<Database>;

/** Rows are written in chunks of this many so one statement never gets huge. */
const CHUNK = 500;

function chunks<T>(items: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size)
    out.push(items.slice(index, index + size));
  return out;
}

const FINISHED = sql`('SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED')`;

export interface JobRow {
  id: string;
  organization_id: string;
  attempt_id: string;
  exam_id: string;
  answer_key_version: number;
  kind: JobKind;
  status: string;
  attempts: number;
  max_attempts: number;
  re_evaluation_id: string | null;
}

export interface AttemptFacts {
  id: string;
  organization_id: string;
  school_id: string | null;
  exam_id: string;
  student_id: string;
  status: string;
  submitted_at: Date | null;
  template_version_id: string | null;
  pass_marks: string | null;
  total_marks: string;
  answer_key_version: number;
  level_sequence: number;
  category_id: string | null;
  student_school_id: string | null;
  /** The rules captured when the attempt started (null for attempts that started before). */
  rules_snapshot: unknown;
}

export interface TemplateFacts {
  scoringConfig: unknown;
  overallPassPercentage: number | null;
  progression: { type: 'NONE' | 'RANK' | 'PERCENTILE'; value: number | null };
  sectionMinimums: Map<number, number>;
}

export interface ActiveEvaluation {
  id: string;
  evaluation_version: number;
  score: string;
  result: string;
  qualification_status: string;
}

/**
 * Reads and writes of exam evaluation (docs/exam-evaluation-api.md). The writes of one evaluation
 * are multi-row statements (a handful of queries per attempt, never one per question), so a
 * worker keeps up with a burst of submissions.
 */
export class ExamEvaluationRepository {
  constructor(private readonly db: Db) {}

  // --- jobs -----------------------------------------------------------------------------------

  /** Queues the job of an attempt; the unique key makes a second delivery a no-op. */
  async enqueueJob(values: {
    organizationId: string;
    attemptId: string;
    examId: string;
    answerKeyVersion: number;
    kind: JobKind;
    priority: number;
    reEvaluationId?: string | null;
    maxAttempts?: number;
  }): Promise<boolean> {
    const result = await sql`
      insert into exam_evaluation_jobs
        (organization_id, attempt_id, exam_id, answer_key_version, kind, priority, re_evaluation_id,
         max_attempts)
      values (${values.organizationId}, ${values.attemptId}, ${values.examId},
              ${values.answerKeyVersion}, ${values.kind}, ${values.priority},
              ${values.reEvaluationId ?? null}, ${values.maxAttempts ?? 5})
      on conflict (attempt_id, answer_key_version) do nothing
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  /** The current answer key version of an exam (the job key of a first evaluation). */
  async answerKeyVersionOf(examId: string): Promise<number> {
    const row = await this.db
      .selectFrom('exams')
      .select('answer_key_version')
      .where('id', '=', examId)
      .executeTakeFirst();
    return row?.answer_key_version ?? 1;
  }

  /**
   * Claims up to `limit` due jobs for `workerId` in one statement (`FOR UPDATE SKIP LOCKED`): two
   * workers never get the same job. Marks them PROCESSING and counts the attempt.
   */
  async claimJobs(limit: number, workerId: string, at: Date | null): Promise<JobRow[]> {
    // The database clock decides what is due (`run_after` is written with it); a test can inject one.
    const now = at ?? sql`now()`;
    const result = await sql<JobRow>`
      update exam_evaluation_jobs j
      set status = 'PROCESSING', attempts = j.attempts + 1, locked_at = ${now},
          locked_by = ${workerId}, last_attempt_at = ${now}
      where j.id in (
        select id from exam_evaluation_jobs
        where status in ('QUEUED', 'RETRYING') and run_after <= ${now}
        order by priority, run_after, created_at
        limit ${limit}
        for update skip locked
      )
      returning j.id, j.organization_id, j.attempt_id, j.exam_id, j.answer_key_version, j.kind,
                j.status, j.attempts, j.max_attempts, j.re_evaluation_id
    `.execute(this.db);
    return result.rows;
  }

  /** The job, if it is still ours (a reclaimed job belongs to someone else), locked. */
  async lockOwnJob(jobId: string, workerId: string): Promise<JobRow | undefined> {
    const row = await this.db
      .selectFrom('exam_evaluation_jobs')
      .select([
        'id',
        'organization_id',
        'attempt_id',
        'exam_id',
        'answer_key_version',
        'kind',
        'status',
        'attempts',
        'max_attempts',
        're_evaluation_id',
      ])
      .where('id', '=', jobId)
      .where('status', '=', 'PROCESSING')
      .where('locked_by', '=', workerId)
      .forUpdate()
      .executeTakeFirst();
    return row;
  }

  async completeJob(jobId: string, now: Date, status: 'COMPLETED' | 'CANCELLED' = 'COMPLETED') {
    await sql`
      update exam_evaluation_jobs
      set status = ${status}, completed_at = ${now}, locked_at = null, locked_by = null,
          last_error_code = null, last_error_message = null
      where id = ${jobId}
    `.execute(this.db);
  }

  /** Back to the queue with a delay, or FAILED (dead letter) once the attempts are used up. */
  async failJob(
    jobId: string,
    values: { code: string; message: string; retryAt: Date | null; now: Date },
  ): Promise<'RETRYING' | 'FAILED'> {
    const permanent = values.retryAt === null;
    const result = await sql<{ status: 'RETRYING' | 'FAILED' }>`
      update exam_evaluation_jobs
      set status = case when ${permanent} or attempts >= max_attempts then 'FAILED' else 'RETRYING' end,
          run_after = coalesce(${values.retryAt}::timestamptz, run_after),
          locked_at = null, locked_by = null,
          last_error_code = ${values.code.slice(0, 100)},
          last_error_message = ${values.message.slice(0, 500)},
          completed_at = case when ${permanent} or attempts >= max_attempts
                              then ${values.now}::timestamptz else null end
      where id = ${jobId}
      returning status
    `.execute(this.db);
    return result.rows[0]?.status ?? 'FAILED';
  }

  /** PROCESSING jobs whose worker vanished go back to the queue (retried, never lost). */
  async reclaimStuck(olderThan: Date): Promise<number> {
    const result = await sql`
      update exam_evaluation_jobs
      set status = case when attempts >= max_attempts then 'FAILED' else 'RETRYING' end,
          locked_at = null, locked_by = null, run_after = now(),
          last_error_code = 'WORKER_TIMEOUT',
          last_error_message = 'The worker did not finish this job in time.',
          completed_at = case when attempts >= max_attempts then now() else null end
      where status = 'PROCESSING' and locked_at < ${olderThan}
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }

  async retryFailed(examId: string): Promise<number> {
    const result = await sql`
      update exam_evaluation_jobs
      set status = 'QUEUED', attempts = 0, run_after = now(), completed_at = null,
          last_error_code = null, last_error_message = null
      where exam_id = ${examId} and status = 'FAILED'
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }

  /** Unfinished evaluation jobs of an exam (they block ranking and publication). */
  async unfinishedJobs(examId: string, kind?: JobKind): Promise<number> {
    let query = this.db
      .selectFrom('exam_evaluation_jobs')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('exam_id', '=', examId)
      .where('status', 'in', ['QUEUED', 'PROCESSING', 'RETRYING']);
    if (kind) query = query.where('kind', '=', kind);
    const row = await query.executeTakeFirstOrThrow();
    return Number(row.total);
  }

  async jobCounts(examId: string | null, organizationId: string | null) {
    const result = await sql<{ status: string; total: string }>`
      select status, count(*) as total from exam_evaluation_jobs
      where (${examId}::uuid is null or exam_id = ${examId})
        and (${organizationId}::uuid is null or organization_id = ${organizationId})
      group by status
    `.execute(this.db);
    const counts: Record<string, number> = {};
    for (const row of result.rows) counts[row.status] = Number(row.total);
    return counts;
  }

  async queueTimings(organizationId: string | null, now: Date) {
    const result = await sql<{ oldest: Date | null; avg_ms: string | null }>`
      select
        (select min(created_at) from exam_evaluation_jobs
          where status in ('QUEUED', 'RETRYING')
            and (${organizationId}::uuid is null or organization_id = ${organizationId})) as oldest,
        (select avg(extract(epoch from (completed_at - created_at)) * 1000)
          from exam_evaluation_jobs
          where status = 'COMPLETED' and completed_at > ${now}::timestamptz - interval '1 hour'
            and (${organizationId}::uuid is null or organization_id = ${organizationId})) as avg_ms
    `.execute(this.db);
    const row = result.rows[0];
    return {
      oldestQueuedAt: row?.oldest ?? null,
      avgProcessingMs: row?.avg_ms == null ? null : Math.round(Number(row.avg_ms)),
    };
  }

  async failedJobs(examId: string, limit = 50) {
    return this.db
      .selectFrom('exam_evaluation_jobs')
      .select([
        'id',
        'attempt_id',
        'last_error_code',
        'last_error_message',
        'attempts',
        'last_attempt_at',
      ])
      .where('exam_id', '=', examId)
      .where('status', '=', 'FAILED')
      .orderBy('last_attempt_at', 'desc')
      .limit(limit)
      .execute();
  }

  // --- the attempt to evaluate ----------------------------------------------------------------

  async attemptFacts(attemptId: string): Promise<AttemptFacts | undefined> {
    const result = await sql<AttemptFacts>`
      select a.id, a.organization_id, a.school_id, a.exam_id, a.student_id, a.status, a.submitted_at,
             a.rules_snapshot, e.template_version_id, e.pass_marks, e.total_marks,
             e.answer_key_version,
             l.sequence as level_sequence, sp.category_id, sp.school_id as student_school_id
      from exam_attempts a
      join exams e on e.id = a.exam_id
      join exam_levels l on l.id = e.exam_level_id
      left join student_profiles sp on sp.user_id = a.student_id
      where a.id = ${attemptId}
    `.execute(this.db);
    return result.rows[0];
  }

  async template(versionId: string | null): Promise<TemplateFacts | undefined> {
    if (!versionId) return undefined;
    const version = await this.db
      .selectFrom('exam_template_versions')
      .select([
        'scoring_config',
        'overall_pass_percentage',
        'progression_type',
        'progression_value',
      ])
      .where('id', '=', versionId)
      .executeTakeFirst();
    if (!version) return undefined;
    const sections = await this.db
      .selectFrom('exam_template_sections')
      .select(['position', 'minimum_score'])
      .where('version_id', '=', versionId)
      .execute();
    return {
      scoringConfig: version.scoring_config,
      overallPassPercentage:
        version.overall_pass_percentage === null ? null : Number(version.overall_pass_percentage),
      progression: {
        type: version.progression_type,
        value: version.progression_value === null ? null : Number(version.progression_value),
      },
      sectionMinimums: new Map(
        sections.flatMap((section) =>
          section.minimum_score === null
            ? []
            : [[section.position, Number(section.minimum_score)] as const],
        ),
      ),
    };
  }

  async levels(organizationId: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['code', 'sequence'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .execute();
  }

  /** The attempt's composed questions with the student's answers and the keys, in one query. */
  async questionInputs(attemptId: string): Promise<QuestionInput[]> {
    const result = await sql<{
      question_id: string;
      position: number;
      section_position: number;
      section_name: string;
      marks: string;
      negative_marks: string;
      type: string;
      answer_key: unknown;
      correct_option_ids: string[] | null;
      answered_at: Date | null;
      selected_option_ids: string[] | null;
      numeric_answer: string | null;
      answer_text: string | null;
    }>`
      select q.question_id, q.position, q.section_position, q.section_name, q.marks,
             q.negative_marks, qu.type, qu.answer_key,
             (select array_agg(o.id) from question_options o
               where o.question_id = q.question_id and o.is_correct) as correct_option_ids,
             aa.answered_at, aa.selected_option_ids, aa.numeric_answer, aa.answer_text
      from exam_attempt_questions q
      join questions qu on qu.id = q.question_id
      left join attempt_answers aa on aa.attempt_id = q.attempt_id and aa.question_id = q.question_id
      where q.attempt_id = ${attemptId}
      order by q.position
    `.execute(this.db);
    return result.rows.map((row) => ({
      questionId: row.question_id,
      position: row.position,
      sectionPosition: row.section_position,
      sectionName: row.section_name,
      type: row.type,
      marks: Number(row.marks),
      negativeMarks: Number(row.negative_marks),
      correctOptionIds: row.correct_option_ids ?? [],
      answerKey: row.answer_key,
      answered: row.answered_at !== null,
      selectedOptionIds: row.selected_option_ids ?? [],
      numeric: row.numeric_answer === null ? null : Number(row.numeric_answer),
      text: row.answer_text,
    }));
  }

  // --- evaluations ----------------------------------------------------------------------------

  async evaluationFor(attemptId: string, answerKeyVersion: number) {
    return this.db
      .selectFrom('exam_evaluations')
      .select(['id', 'status'])
      .where('attempt_id', '=', attemptId)
      .where('answer_key_version', '=', answerKeyVersion)
      .executeTakeFirst();
  }

  async activeEvaluation(attemptId: string): Promise<ActiveEvaluation | undefined> {
    return this.db
      .selectFrom('exam_evaluations')
      .select(['id', 'evaluation_version', 'score', 'result', 'qualification_status'])
      .where('attempt_id', '=', attemptId)
      .where('is_active', '=', true)
      .where('status', '=', 'COMPLETED')
      .executeTakeFirst();
  }

  async nextEvaluationVersion(attemptId: string): Promise<number> {
    const row = await this.db
      .selectFrom('exam_evaluations')
      .select((eb) => eb.fn.max('evaluation_version').as('latest'))
      .where('attempt_id', '=', attemptId)
      .executeTakeFirst();
    return (row?.latest ?? 0) + 1;
  }

  /**
   * Stores one complete evaluation: deactivates the previous active one, inserts the new row, its
   * question and section rows, and writes the scores onto the attempt's answers.
   */
  async storeEvaluation(values: {
    attempt: AttemptFacts;
    answerKeyVersion: number;
    evaluationVersion: number;
    score: AttemptScore;
    questions: readonly QuestionInput[];
    result: 'PASS' | 'FAIL';
    qualification: QualificationStatus;
    nextLevel: string | null;
    config: ScoringConfig;
    now: Date;
  }): Promise<string> {
    const { attempt, score } = values;
    await sql`
      update exam_evaluations set is_active = false where attempt_id = ${attempt.id} and is_active
    `.execute(this.db);
    const inserted = await sql<{ id: string }>`
      insert into exam_evaluations
        (organization_id, attempt_id, exam_id, student_id, school_id, category_id,
         answer_key_version, evaluation_version, status, is_active, maximum_marks, score, percentage,
         correct_count, incorrect_count, unanswered_count, attempted_count, result,
         qualification_status, next_level_code, warnings, config_snapshot, evaluated_at)
      values (${attempt.organization_id}, ${attempt.id}, ${attempt.exam_id}, ${attempt.student_id},
              ${attempt.student_school_id ?? attempt.school_id}, ${attempt.category_id},
              ${values.answerKeyVersion}, ${values.evaluationVersion}, 'COMPLETED', true,
              ${score.maximumMarks}, ${score.score}, ${score.percentage}, ${score.correct},
              ${score.incorrect}, ${score.unanswered}, ${score.attempted}, ${values.result},
              ${values.qualification}, ${values.nextLevel},
              ${JSON.stringify(score.warnings)}::jsonb, ${JSON.stringify(values.config)}::jsonb,
              ${values.now})
      returning id
    `.execute(this.db);
    const evaluationId = inserted.rows[0]?.id;
    if (!evaluationId) throw new Error('evaluation was not stored');

    const byId = new Map(values.questions.map((question) => [question.questionId, question]));
    for (const part of chunks(score.questions)) {
      const rows = part.map((item) => {
        const question = byId.get(item.questionId);
        const studentAnswer = !question?.answered
          ? null
          : question.type === 'NUMERIC'
            ? { text: question.text, numeric: question.numeric }
            : { optionIds: question.selectedOptionIds };
        const reference = !question
          ? null
          : question.type === 'NUMERIC'
            ? { answerKey: question.answerKey }
            : { optionIds: question.correctOptionIds };
        return sql`(${evaluationId}::uuid, ${item.questionId}::uuid, ${item.position}::int,
          ${item.sectionPosition}::int, ${item.type}::text,
          ${studentAnswer === null ? null : JSON.stringify(studentAnswer)}::jsonb,
          ${reference === null ? null : JSON.stringify(reference)}::jsonb, ${item.isCorrect}::boolean,
          ${item.marksAwarded}::numeric, ${item.negativeMarks}::numeric, ${item.finalMarks}::numeric)`;
      });
      await sql`
        insert into exam_evaluation_questions
          (evaluation_id, question_id, position, section_position, question_type, student_answer,
           correct_answer_reference, is_correct, marks_awarded, negative_marks, final_marks)
        values ${sql.join(rows)}
      `.execute(this.db);
    }
    if (score.sections.length > 0) {
      const rows = score.sections.map(
        (section) => sql`(${evaluationId}, ${section.position}, ${section.name.slice(0, 100)},
          ${section.maximumMarks}, ${section.score}, ${section.percentage}, ${section.totalQuestions},
          ${section.attempted}, ${section.correct}, ${section.incorrect}, ${section.unanswered})`,
      );
      await sql`
        insert into exam_evaluation_sections
          (evaluation_id, section_position, section_name, maximum_marks, score, percentage,
           total_questions, attempted_count, correct_count, incorrect_count, unanswered_count)
        values ${sql.join(rows)}
      `.execute(this.db);
    }
    // The student's answer rows keep the latest scoring (is_correct / marks_awarded).
    for (const part of chunks(score.questions.filter((item) => item.isCorrect !== null))) {
      const rows = part.map(
        (item) =>
          sql`(${item.questionId}::uuid, ${item.isCorrect}::boolean, ${item.finalMarks}::numeric)`,
      );
      await sql`
        update attempt_answers aa
        set is_correct = v.is_correct, marks_awarded = v.marks
        from (values ${sql.join(rows)}) as v(question_id, is_correct, marks)
        where aa.attempt_id = ${attempt.id} and aa.question_id = v.question_id
      `.execute(this.db);
    }
    return evaluationId;
  }

  /** The `results` row is the active projection: inserted once, then updated in place. */
  async projectResult(values: {
    attempt: AttemptFacts;
    score: AttemptScore;
    result: 'PASS' | 'FAIL';
  }): Promise<void> {
    const { attempt, score } = values;
    if (score.maximumMarks <= 0) return;
    const upserted = await sql<{ id: string }>`
      insert into results
        (organization_id, school_id, exam_id, student_id, attempt_id, total_marks, marks_obtained,
         percentage, correct_count, incorrect_count, unanswered_count, outcome, status, computed_at)
      values (${attempt.organization_id}, ${attempt.school_id}, ${attempt.exam_id},
              ${attempt.student_id}, ${attempt.id}, ${score.maximumMarks}, ${score.score},
              ${Math.min(100, score.percentage)}, ${score.correct}, ${score.incorrect},
              ${score.unanswered}, ${values.result}, 'PROVISIONAL', now())
      on conflict (attempt_id) do update
        set total_marks = excluded.total_marks, marks_obtained = excluded.marks_obtained,
            percentage = excluded.percentage, correct_count = excluded.correct_count,
            incorrect_count = excluded.incorrect_count, unanswered_count = excluded.unanswered_count,
            outcome = excluded.outcome, computed_at = now()
      returning id
    `.execute(this.db);
    const resultId = upserted.rows[0]?.id;
    if (!resultId) return;
    await sql`delete from result_section_scores where result_id = ${resultId}`.execute(this.db);
    const used = new Set<string>();
    const rows = score.sections
      .filter((section) => section.maximumMarks > 0)
      .map((section) => {
        let name = section.name.slice(0, 100);
        if (used.has(name)) name = `${name.slice(0, 90)} (${section.position})`;
        used.add(name);
        return sql`(${resultId}, ${name}, ${section.maximumMarks}, ${Math.max(0, section.score)},
          ${section.correct}, ${section.incorrect}, ${section.unanswered})`;
      });
    if (rows.length > 0) {
      await sql`
        insert into result_section_scores
          (result_id, section, total_marks, marks_obtained, correct_count, incorrect_count,
           unanswered_count)
        values ${sql.join(rows)}
      `.execute(this.db);
    }
  }

  async insertAudit(values: {
    attemptId: string;
    examId: string;
    reEvaluationId: string | null;
    oldVersion: number;
    newVersion: number;
    oldScore: string;
    newScore: number;
    oldResult: string;
    newResult: string;
    oldQualification: string | null;
    newQualification: string;
    answerKeyVersion: number;
    reason: string;
    performedBy: string | null;
  }): Promise<void> {
    await sql`
      insert into exam_evaluation_audit
        (attempt_id, exam_id, re_evaluation_id, old_evaluation_version, new_evaluation_version,
         old_score, new_score, old_result, new_result, old_qualification, new_qualification,
         answer_key_version, reason, performed_by)
      values (${values.attemptId}, ${values.examId}, ${values.reEvaluationId}, ${values.oldVersion},
              ${values.newVersion}, ${values.oldScore}, ${values.newScore}, ${values.oldResult},
              ${values.newResult}, ${values.oldQualification}, ${values.newQualification},
              ${values.answerKeyVersion}, ${values.reason.slice(0, 500)}, ${values.performedBy})
    `.execute(this.db);
  }

  // --- ranking --------------------------------------------------------------------------------

  /** Locks the exam row so two re-evaluations of one exam never interleave. */
  async lockExam(examId: string) {
    return this.db
      .selectFrom('exams')
      .select([
        'id',
        'organization_id',
        'answer_key_version',
        'template_version_id',
        'exam_level_id',
      ])
      .where('id', '=', examId)
      .forUpdate()
      .executeTakeFirst();
  }

  async advisoryLock(key: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(this.db);
  }

  /**
   * The population: each student's latest finished attempt, with its active evaluation. A result
   * an admin withheld or disqualified (docs/result-review-api.md) takes no part in ranking or
   * rank-based qualification until a later decision re-admits it.
   */
  async population(
    examId: string,
  ): Promise<(RankRow & { attemptId: string; studentId: string; result: 'PASS' | 'FAIL' })[]> {
    const result = await sql<{
      evaluation_id: string;
      attempt_id: string;
      student_id: string;
      category_id: string | null;
      school_id: string | null;
      score: string;
      correct_count: number;
      incorrect_count: number;
      submitted_at: Date;
      result: 'PASS' | 'FAIL';
      section_scores: string[] | null;
    }>`
      select ev.id as evaluation_id, ev.attempt_id, ev.student_id, ev.category_id, ev.school_id,
             ev.result, ev.score, ev.correct_count, ev.incorrect_count, a.submitted_at,
             (select array_agg(s.score order by s.section_position)
                from exam_evaluation_sections s where s.evaluation_id = ev.id) as section_scores
      from exam_evaluations ev
      join exam_attempts a on a.id = ev.attempt_id
      where ev.exam_id = ${examId} and ev.is_active and ev.status = 'COMPLETED'
        and a.status in ('SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED')
        and not exists (
          select 1 from results rv
          where rv.attempt_id = a.id and rv.review_status in ('WITHHELD', 'DISQUALIFIED'))
        and a.attempt_number = (
          select max(b.attempt_number) from exam_attempts b
          where b.exam_id = a.exam_id and b.student_id = a.student_id
            and b.status in ('SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED'))
    `.execute(this.db);
    return result.rows.map((row) => ({
      evaluationId: row.evaluation_id,
      attemptId: row.attempt_id,
      studentId: row.student_id,
      result: row.result,
      categoryId: row.category_id,
      schoolId: row.school_id,
      score: Number(row.score),
      correct: row.correct_count,
      incorrect: row.incorrect_count,
      submittedAt: row.submitted_at,
      sectionScores: (row.section_scores ?? []).map(Number),
    }));
  }

  async replaceRankings(
    examId: string,
    runId: string,
    now: Date,
    rankings: readonly {
      evaluationId: string;
      categoryId: string | null;
      schoolId: string | null;
      overallRank: number;
      overallTotal: number;
      categoryRank: number | null;
      categoryTotal: number | null;
      schoolRank: number | null;
      schoolTotal: number | null;
      percentile: number;
    }[],
  ): Promise<void> {
    await sql`delete from exam_rankings where exam_id = ${examId}`.execute(this.db);
    for (const part of chunks(rankings)) {
      const rows = part.map(
        (item) => sql`(${item.evaluationId}::uuid, ${examId}::uuid, ${item.categoryId}::uuid,
          ${item.schoolId}::uuid, ${item.overallRank}::int, ${item.overallTotal}::int,
          ${item.categoryRank}::int, ${item.categoryTotal}::int, ${item.schoolRank}::int,
          ${item.schoolTotal}::int, ${item.percentile}::numeric, ${runId}::uuid, ${now}::timestamptz)`,
      );
      await sql`
        insert into exam_rankings
          (evaluation_id, exam_id, category_id, school_id, overall_rank, overall_total,
           category_rank, category_total, school_rank, school_total, percentile, ranking_run_id,
           computed_at)
        values ${sql.join(rows)}
      `.execute(this.db);
    }
    // The overall rank and percentile are also kept on the result row students and reports read.
    for (const part of chunks(rankings)) {
      const rows = part.map(
        (item) =>
          sql`(${item.evaluationId}::uuid, ${item.overallRank}::int, ${item.percentile}::numeric)`,
      );
      await sql`
        update results r
        set rank = v.rank, percentile = v.percentile
        from (values ${sql.join(rows)}) as v(evaluation_id, rank, percentile)
        join exam_evaluations ev on ev.id = v.evaluation_id
        where r.attempt_id = ev.attempt_id
      `.execute(this.db);
    }
    // The anonymous section comparison uses exactly this ranking population (only aggregates).
    await sql`delete from exam_section_statistics where exam_id = ${examId}`.execute(this.db);
    await sql`
      insert into exam_section_statistics
        (exam_id, section_position, population, average_score, top_score, ranking_run_id, computed_at)
      select ${examId}::uuid, es.section_position, count(*)::int, round(avg(es.score), 2),
             max(es.score), ${runId}::uuid, ${now}::timestamptz
      from exam_rankings rk
      join exam_evaluation_sections es on es.evaluation_id = rk.evaluation_id
      where rk.exam_id = ${examId}
      group by es.section_position
    `.execute(this.db);
  }

  /** Rank/percentile based qualification is decided once the ranking exists. */
  async setQualifications(
    items: readonly {
      evaluationId: string;
      qualification: QualificationStatus;
      nextLevel: string | null;
    }[],
  ): Promise<void> {
    for (const part of chunks(items)) {
      const rows = part.map(
        (item) =>
          sql`(${item.evaluationId}::uuid, ${item.qualification}::text, ${item.nextLevel}::text)`,
      );
      await sql`
        update exam_evaluations ev
        set qualification_status = v.qualification, next_level_code = v.next_level
        from (values ${sql.join(rows)}) as v(id, qualification, next_level)
        where ev.id = v.id
          and (ev.qualification_status is distinct from v.qualification
               or ev.next_level_code is distinct from v.next_level)
      `.execute(this.db);
    }
  }

  async createRankingRun(values: {
    organizationId: string;
    examId: string;
    triggeredBy: 'SYSTEM' | 'ADMIN';
    requestedBy: string | null;
  }): Promise<string | undefined> {
    const result = await sql<{ id: string }>`
      insert into exam_ranking_runs (organization_id, exam_id, triggered_by, requested_by)
      values (${values.organizationId}, ${values.examId}, ${values.triggeredBy}, ${values.requestedBy})
      on conflict (exam_id) where status in ('QUEUED', 'RUNNING') do nothing
      returning id
    `.execute(this.db);
    return result.rows[0]?.id;
  }

  /** Claims the oldest queued run (of one exam when given; skip locked) and marks it RUNNING. */
  async claimRankingRun(now: Date, examId: string | null = null) {
    const result = await sql<{ id: string; exam_id: string; organization_id: string }>`
      update exam_ranking_runs
      set status = 'RUNNING', started_at = ${now}
      where id = (
        select id from exam_ranking_runs
        where status = 'QUEUED' and (${examId}::uuid is null or exam_id = ${examId})
        order by queued_at limit 1 for update skip locked)
      returning id, exam_id, organization_id
    `.execute(this.db);
    return result.rows[0];
  }

  async finishRankingRun(
    runId: string,
    values: { status: 'COMPLETED' | 'FAILED'; population: number; error?: string; now: Date },
  ) {
    await sql`
      update exam_ranking_runs
      set status = ${values.status}, population = ${values.population},
          error = ${values.error?.slice(0, 500) ?? null}, completed_at = ${values.now}
      where id = ${runId}
    `.execute(this.db);
  }

  /** A RUNNING run from a crashed worker is failed so a new one can start. */
  async failStaleRankingRuns(olderThan: Date): Promise<number> {
    const result = await sql`
      update exam_ranking_runs
      set status = 'FAILED', error = 'The worker did not finish this run in time.', completed_at = now()
      where status = 'RUNNING' and started_at < ${olderThan}
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }

  /** Exams with evaluations newer than their last ranking and nothing in flight. */
  async examsNeedingRanking(
    now: Date,
    debounceMs: number,
  ): Promise<{ id: string; organization_id: string }[]> {
    const result = await sql<{ id: string; organization_id: string }>`
      select e.id, e.organization_id
      from exams e
      where exists (select 1 from exam_evaluations ev
                    where ev.exam_id = e.id and ev.is_active and ev.status = 'COMPLETED')
        and not exists (select 1 from exam_evaluation_jobs j
                        where j.exam_id = e.id and j.status in ('QUEUED', 'PROCESSING', 'RETRYING'))
        and not exists (select 1 from exam_ranking_runs r
                        where r.exam_id = e.id and r.status in ('QUEUED', 'RUNNING'))
        and (
          not exists (select 1 from exam_ranking_runs r
                      where r.exam_id = e.id and r.status = 'COMPLETED')
          or (select max(ev.evaluated_at) from exam_evaluations ev
              where ev.exam_id = e.id and ev.is_active and ev.status = 'COMPLETED')
             > (select max(r.started_at) from exam_ranking_runs r
                where r.exam_id = e.id and r.status = 'COMPLETED')
        )
        and not exists (select 1 from exam_ranking_runs r
                        where r.exam_id = e.id and r.status = 'COMPLETED'
                          and r.completed_at
                              > ${now}::timestamptz - (${debounceMs}::int * interval '1 millisecond'))
      limit 50
    `.execute(this.db);
    return result.rows;
  }

  async latestRankingRun(examId: string) {
    return this.db
      .selectFrom('exam_ranking_runs')
      .select(['id', 'status', 'population', 'completed_at', 'started_at', 'queued_at', 'error'])
      .where('exam_id', '=', examId)
      .orderBy('queued_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  async lastCompletedRanking(examId: string) {
    return this.db
      .selectFrom('exam_ranking_runs')
      .select(['id', 'completed_at', 'started_at', 'population'])
      .where('exam_id', '=', examId)
      .where('status', '=', 'COMPLETED')
      .orderBy('started_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  async latestEvaluationAt(examId: string): Promise<Date | null> {
    const row = await this.db
      .selectFrom('exam_evaluations')
      .select((eb) => eb.fn.max('evaluated_at').as('latest'))
      .where('exam_id', '=', examId)
      .where('is_active', '=', true)
      .where('status', '=', 'COMPLETED')
      .executeTakeFirst();
    return row?.latest ?? null;
  }

  // --- publication ----------------------------------------------------------------------------

  /** Finished attempts of the exam and how many already have an active evaluation. */
  async coverage(examId: string) {
    const result = await sql<{
      finished: string;
      evaluated: string;
      provisional: string;
      published: string;
    }>`
      select
        (select count(*) from exam_attempts a
          where a.exam_id = ${examId} and a.status in ${FINISHED}
            and exists (select 1 from exam_attempt_questions q where q.attempt_id = a.id)) as finished,
        (select count(*) from exam_attempts a
          where a.exam_id = ${examId} and a.status in ${FINISHED}
            and exists (select 1 from exam_evaluations ev
                        where ev.attempt_id = a.id and ev.is_active and ev.status = 'COMPLETED')) as evaluated,
        (select count(*) from results where exam_id = ${examId} and status = 'PROVISIONAL') as provisional,
        (select count(*) from results where exam_id = ${examId} and status = 'PUBLISHED') as published
    `.execute(this.db);
    const row = result.rows[0];
    return {
      finished: Number(row?.finished ?? 0),
      evaluated: Number(row?.evaluated ?? 0),
      provisional: Number(row?.provisional ?? 0),
      published: Number(row?.published ?? 0),
    };
  }

  /**
   * The latest review decision that withheld, disqualified or re-admitted a result of the exam
   * (docs/result-review-api.md): it changes the ranking population.
   */
  async latestPopulationChangeAt(examId: string): Promise<Date | null> {
    const result = await sql<{ latest: Date | null }>`
      select max(created_at) as latest from result_reviews
      where exam_id = ${examId} and population_changed
    `.execute(this.db);
    return result.rows[0]?.latest ?? null;
  }

  async lastPublishedAt(examId: string): Promise<Date | null> {
    const result = await sql<{ latest: Date | null }>`
      select max(published_at) as latest from results
      where exam_id = ${examId} and status = 'PUBLISHED'
    `.execute(this.db);
    return result.rows[0]?.latest ?? null;
  }

  // --- re-evaluation --------------------------------------------------------------------------

  async openReEvaluation(examId: string) {
    return this.db
      .selectFrom('exam_re_evaluations')
      .select(['id', 'status'])
      .where('exam_id', '=', examId)
      .where('status', 'in', ['QUEUED', 'PROCESSING'])
      .executeTakeFirst();
  }

  async insertReEvaluation(values: {
    organizationId: string;
    examId: string;
    answerKeyVersion: number;
    reason: string;
    scope: 'ALL_ATTEMPTS' | 'AFFECTED_QUESTIONS';
    questionIds: string[] | null;
    requestedBy: string;
  }): Promise<string> {
    const ids =
      values.questionIds === null
        ? null
        : `{${values.questionIds.map((id) => `"${id}"`).join(',')}}`;
    const result = await sql<{ id: string }>`
      insert into exam_re_evaluations
        (organization_id, exam_id, answer_key_version, reason, scope, question_ids, requested_by)
      values (${values.organizationId}, ${values.examId}, ${values.answerKeyVersion}, ${values.reason},
              ${values.scope}, ${ids}::uuid[], ${values.requestedBy})
      returning id
    `.execute(this.db);
    const id = result.rows[0]?.id;
    if (!id) throw new Error('re-evaluation was not stored');
    return id;
  }

  async bumpAnswerKeyVersion(examId: string, version: number): Promise<void> {
    await sql`update exams set answer_key_version = ${version} where id = ${examId}`.execute(
      this.db,
    );
  }

  /** One job per attempt that has an active evaluation (bulk insert-select; any size). */
  async queueReEvaluationJobs(values: {
    examId: string;
    answerKeyVersion: number;
    reEvaluationId: string;
    questionIds: string[] | null;
    maxAttempts: number;
  }): Promise<number> {
    const ids =
      values.questionIds === null
        ? null
        : `{${values.questionIds.map((id) => `"${id}"`).join(',')}}`;
    const result = await sql`
      insert into exam_evaluation_jobs
        (organization_id, attempt_id, exam_id, answer_key_version, kind, priority, re_evaluation_id,
         max_attempts)
      select a.organization_id, a.id, a.exam_id, ${values.answerKeyVersion}, 'RE_EVALUATION', 200,
             ${values.reEvaluationId}, ${values.maxAttempts}
      from exam_attempts a
      where a.exam_id = ${values.examId} and a.status in ${FINISHED}
        and exists (select 1 from exam_evaluations ev
                    where ev.attempt_id = a.id and ev.is_active and ev.status = 'COMPLETED')
        and (${ids}::uuid[] is null
             or exists (select 1 from exam_attempt_questions q
                        where q.attempt_id = a.id and q.question_id = any(${ids}::uuid[])))
      on conflict (attempt_id, answer_key_version) do nothing
    `.execute(this.db);
    const queued = Number(result.numAffectedRows ?? 0);
    await sql`
      update exam_re_evaluations
      set attempts_queued = ${queued},
          status = case when ${queued} = 0 then 'COMPLETED' else status end,
          completed_at = case when ${queued} = 0 then now() else completed_at end
      where id = ${values.reEvaluationId}
    `.execute(this.db);
    return queued;
  }

  async lockReEvaluation(id: string): Promise<void> {
    await sql`select 1 from exam_re_evaluations where id = ${id} for update`.execute(this.db);
  }

  /** Recomputes a re-evaluation's counters and status from its jobs; says if it just finished. */
  async refreshReEvaluation(
    id: string,
  ): Promise<{ finished: boolean; status: string } | undefined> {
    const before = await sql<{ status: string }>`
      select status from exam_re_evaluations where id = ${id}
    `.execute(this.db);
    const result = await sql<{ status: string }>`
      with counts as (
        select count(*) filter (where status in ('COMPLETED', 'CANCELLED')) as done,
               count(*) filter (where status = 'FAILED') as failed
        from exam_evaluation_jobs where re_evaluation_id = ${id}
      )
      update exam_re_evaluations r
      set completed_count = c.done, failed_count = c.failed,
          status = case when c.done + c.failed >= r.attempts_queued
                        then (case when c.failed > 0 then 'FAILED' else 'COMPLETED' end)
                        else 'PROCESSING' end,
          completed_at = case when c.done + c.failed >= r.attempts_queued
                              then coalesce(r.completed_at, now()) else null end
      from counts c
      where r.id = ${id}
      returning r.status
    `.execute(this.db);
    const status = result.rows[0]?.status;
    if (!status) return undefined;
    const wasOpen = ['QUEUED', 'PROCESSING'].includes(before.rows[0]?.status ?? '');
    return { finished: wasOpen && (status === 'COMPLETED' || status === 'FAILED'), status };
  }

  async reEvaluationById(id: string) {
    return this.db
      .selectFrom('exam_re_evaluations')
      .select(['id', 'reason', 'requested_by', 'answer_key_version', 'exam_id', 'attempts_queued'])
      .where('id', '=', id)
      .executeTakeFirst();
  }

  async recentReEvaluations(examId: string, limit = 5) {
    return this.db
      .selectFrom('exam_re_evaluations')
      .select([
        'id',
        'answer_key_version',
        'reason',
        'scope',
        'status',
        'attempts_queued',
        'completed_count',
        'failed_count',
        'requested_by',
        'requested_at',
        'completed_at',
      ])
      .where('exam_id', '=', examId)
      .orderBy('requested_at', 'desc')
      .limit(limit)
      .execute();
  }

  // --- reads for the APIs ----------------------------------------------------------------------

  async examOf(examId: string) {
    return this.db
      .selectFrom('exams')
      .select(['id', 'organization_id', 'answer_key_version', 'template_version_id'])
      .where('id', '=', examId)
      .executeTakeFirst();
  }

  async attemptOwned(attemptId: string, studentId: string) {
    return this.db
      .selectFrom('exam_attempts')
      .select(['id', 'status', 'exam_id', 'organization_id'])
      .where('id', '=', attemptId)
      .where('student_id', '=', studentId)
      .executeTakeFirst();
  }

  async latestJobStatus(attemptId: string): Promise<string | undefined> {
    const row = await this.db
      .selectFrom('exam_evaluation_jobs')
      .select('status')
      .where('attempt_id', '=', attemptId)
      .orderBy('answer_key_version', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row?.status;
  }

  async publishedResult(attemptId: string) {
    const result = await sql<{
      evaluation_id: string;
      evaluation_version: number;
      score: string;
      maximum_marks: string;
      percentage: string;
      result: 'PASS' | 'FAIL';
      qualification_status: QualificationStatus;
      next_level_code: string | null;
      published_at: Date | null;
      results_status: string;
      exam_id: string;
      exam_title: string;
      exam_status: string;
      exam_ends_at: Date | null;
      max_attempts: number;
      organization_id: string;
      organization_name: string;
      level_code: string;
      level_name: string;
      level_sequence: number;
      student_name: string;
      overall_rank: number | null;
      overall_total: number | null;
      category_rank: number | null;
      category_total: number | null;
      school_rank: number | null;
      school_total: number | null;
      percentile: string | null;
    }>`
      select ev.id as evaluation_id, ev.evaluation_version, ev.score, ev.maximum_marks, ev.percentage,
             ev.result, ev.qualification_status, ev.next_level_code, r.published_at,
             r.status as results_status,
             e.id as exam_id, e.title as exam_title, e.status as exam_status,
             e.ends_at as exam_ends_at, e.max_attempts, e.organization_id,
             l.code as level_code, l.name as level_name, l.sequence as level_sequence,
             sp.full_name as student_name, o.name as organization_name,
             rk.overall_rank, rk.overall_total, rk.category_rank, rk.category_total, rk.school_rank,
             rk.school_total, rk.percentile
      from exam_evaluations ev
      join exams e on e.id = ev.exam_id
      join exam_levels l on l.id = e.exam_level_id
      join student_profiles sp on sp.user_id = ev.student_id
      join organizations o on o.id = e.organization_id
      left join results r on r.attempt_id = ev.attempt_id
      left join exam_rankings rk on rk.evaluation_id = ev.id
      where ev.attempt_id = ${attemptId} and ev.is_active and ev.status = 'COMPLETED'
    `.execute(this.db);
    return result.rows[0];
  }

  async sectionsOf(evaluationId: string) {
    return this.db
      .selectFrom('exam_evaluation_sections')
      .select([
        'section_position',
        'section_name',
        'score',
        'maximum_marks',
        'percentage',
        'correct_count',
        'incorrect_count',
        'unanswered_count',
      ])
      .where('evaluation_id', '=', evaluationId)
      .orderBy('section_position')
      .execute();
  }

  /** The anonymous per-section average and top score of the exam's latest ranking. */
  async sectionStatistics(examId: string) {
    return this.db
      .selectFrom('exam_section_statistics')
      .select(['section_position', 'population', 'average_score', 'top_score'])
      .where('exam_id', '=', examId)
      .execute();
  }

  /** The student's finished attempts of one exam (for whether a re-attempt is left). */
  async finishedAttemptCount(studentId: string, examId: string): Promise<number> {
    const row = await sql<{ count: number }>`
      select count(*)::int as count from exam_attempts
      where student_id = ${studentId} and exam_id = ${examId} and status in ${FINISHED}
    `.execute(this.db);
    return row.rows[0]?.count ?? 0;
  }

  /** The active level of an organization with this sequence (the next level of a result). */
  async levelOfSequence(organizationId: string, sequence: number) {
    return this.db
      .selectFrom('exam_levels')
      .select(['code', 'name', 'sequence'])
      .where('organization_id', '=', organizationId)
      .where('sequence', '=', sequence)
      .where('is_active', '=', true)
      .executeTakeFirst();
  }
}
