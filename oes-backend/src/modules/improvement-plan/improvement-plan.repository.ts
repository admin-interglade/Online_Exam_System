import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type {
  ActivityType,
  MaterialStatus,
  PlanStatus,
  PracticeScope,
  PracticeStatus,
  TestDifficulty,
  TopicPriority,
  TopicStatus,
} from './improvement-plan.tables.js';

/**
 * Data access of the improvement plan. Every read of a student's plan names the student, so a
 * plan, material or practice test of someone else is simply not found. Cross-module tables (exam
 * evaluations, results, exams) are read with SQL, as the level-eligibility repository does.
 */

/** A published, NOT_QUALIFIED Level 1 result a plan can be generated from. */
export interface PlanSource {
  attempt_id: string;
  student_id: string;
  organization_id: string;
  exam_id: string;
  exam_title: string;
  exam_level_id: string;
  evaluation_id: string;
  percentage: string;
  published_at: Date;
  student_category_id: string | null;
}

/** What is known about one of the student's finished attempts (to say why there is no plan). */
export interface AttemptFacts {
  attempt_id: string;
  student_id: string;
  level_sequence: number;
  result_status: string | null;
  outcome: string | null;
  qualification_status: string | null;
}

export interface SourceFilter {
  readonly attemptId?: string;
  readonly examId?: string;
  readonly studentId?: string;
  /** Only sources that have no plan yet. */
  readonly missingPlan?: boolean;
  /** Keyset: only attempts after this id (batches). */
  readonly afterAttemptId?: string;
  readonly limit?: number;
}

export interface PlanRow {
  id: string;
  organization_id: string;
  student_id: string;
  source_attempt_id: string;
  source_exam_id: string;
  source_exam_title: string;
  exam_level_id: string;
  plan_version: number;
  status: PlanStatus;
  overall_score: string;
  target_score: string;
  strengths: { sectionName: string; scorePercentage: number }[];
  config_snapshot: Record<string, unknown>;
  source_published_at: Date | null;
  note: string | null;
  generated_at: Date;
  last_refreshed_at: Date | null;
  revision: number;
  refresh_progress_count: number;
  refresh_completed_materials: number;
  notified_at: Date | null;
  milestone_notified: number;
}

export interface TopicRow {
  id: string;
  plan_id: string;
  source_key: string;
  section_id: string | null;
  topic_id: string | null;
  section_name: string;
  topic_name: string;
  is_section_level: boolean;
  previous_score: string;
  current_score: string | null;
  priority: TopicPriority;
  status: TopicStatus;
  sort_order: number;
}

export interface MaterialRow {
  id: string;
  plan_id: string;
  topic_row_id: string;
  material_id: string;
  recommendation_priority: number;
  recommendation_reason: string;
  status: MaterialStatus;
  created_at: Date;
}

export interface TestRow {
  id: string;
  plan_id: string;
  topic_row_id: string;
  title: string;
  difficulty: TestDifficulty;
  scope: PracticeScope;
  pool_filter: { topics?: string[]; subject?: string | null; difficulty?: TestDifficulty | null };
  question_count: number;
  duration_minutes: number;
  recommendation_priority: number;
  status: PracticeStatus;
  completed_at: Date | null;
}

export interface ActivityRow {
  id: string;
  material_id: string;
  plan_id: string;
  activity_type: ActivityType;
  progress_percentage: number;
  opened_at: Date | null;
  started_at: Date | null;
  completed_at: Date | null;
}

export interface ProgressRow {
  id: string;
  practice_test_id: string;
  attempt_id: string;
  topic_row_id: string;
  percentage: string;
  score: string;
  completed_at: Date;
}

export interface StudentRow {
  user_id: string;
  organization_id: string;
  school_id: string | null;
  category_id: string | null;
  full_name: string;
  account_status: string;
}

export interface NewPlan {
  organizationId: string;
  studentId: string;
  sourceAttemptId: string;
  sourceExamId: string;
  examLevelId: string;
  planVersion: number;
  overallScore: number;
  targetScore: number;
  strengths: readonly { sectionName: string; scorePercentage: number }[];
  configSnapshot: Record<string, unknown>;
  sourcePublishedAt: Date | null;
}

export interface NewTopic {
  planId: string;
  sourceKey: string;
  sectionId: string | null;
  topicId: string | null;
  sectionName: string;
  topicName: string;
  isSectionLevel: boolean;
  previousScore: number;
  priority: TopicPriority;
  sortOrder: number;
}

export interface NewTest {
  planId: string;
  topicRowId: string;
  title: string;
  difficulty: TestDifficulty;
  scope: PracticeScope;
  poolFilter: { topics?: string[]; subject?: string | null; difficulty?: TestDifficulty | null };
  questionCount: number;
  durationMinutes: number;
  recommendationPriority: number;
}

/** The facts a source needs: published, not qualified, Level 1, not disqualified, usable. */
const ELIGIBLE = sql`
  l.sequence = 1
  and r.status = 'PUBLISHED' and r.outcome <> 'DISQUALIFIED'
  and ev.qualification_status = 'NOT_QUALIFIED'
  and u.status = 'ACTIVE'
  and exists (select 1 from exam_evaluation_sections s where s.evaluation_id = ev.id)
`;

const PLAN_COLUMNS = sql`
  p.id, p.organization_id, p.student_id, p.source_attempt_id, p.source_exam_id,
  e.title as source_exam_title, p.exam_level_id, p.plan_version, p.status,
  p.overall_score::text as overall_score, p.target_score::text as target_score, p.strengths,
  p.config_snapshot, p.source_published_at, p.note, p.generated_at, p.last_refreshed_at,
  p.revision, p.refresh_progress_count, p.refresh_completed_materials, p.notified_at,
  p.milestone_notified
`;

export class ImprovementPlanRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- sources -------------------------------------------------------------------------------------

  async sources(filter: SourceFilter): Promise<PlanSource[]> {
    const conditions = [ELIGIBLE];
    if (filter.attemptId) conditions.push(sql`a.id = ${filter.attemptId}`);
    if (filter.examId) conditions.push(sql`a.exam_id = ${filter.examId}`);
    if (filter.studentId) conditions.push(sql`a.student_id = ${filter.studentId}`);
    if (filter.afterAttemptId) conditions.push(sql`a.id > ${filter.afterAttemptId}`);
    if (filter.missingPlan) {
      conditions.push(sql`not exists (
        select 1 from student_improvement_plans p
        where p.student_id = a.student_id and p.source_attempt_id = a.id)`);
      // A later Level 1 qualification makes an older result's plan pointless (decision 12).
      conditions.push(sql`not exists (
        select 1
        from exam_evaluations lev
        join results lr on lr.attempt_id = lev.attempt_id and lr.status = 'PUBLISHED'
        join exams le on le.id = lev.exam_id
        where lev.student_id = a.student_id and lev.attempt_id <> a.id
          and lev.is_active and lev.status = 'COMPLETED' and lev.qualification_status = 'QUALIFIED'
          and le.exam_level_id = e.exam_level_id and lr.published_at > r.published_at)`);
    }
    const result = await sql<PlanSource>`
      select a.id as attempt_id, a.student_id, a.organization_id, a.exam_id, e.title as exam_title,
             e.exam_level_id, ev.id as evaluation_id, ev.percentage::text as percentage,
             r.published_at, sp.category_id as student_category_id
      from exam_attempts a
      join exams e on e.id = a.exam_id
      join exam_levels l on l.id = e.exam_level_id
      join results r on r.attempt_id = a.id
      join exam_evaluations ev on ev.attempt_id = a.id and ev.is_active and ev.status = 'COMPLETED'
      join student_profiles sp on sp.user_id = a.student_id
      join users u on u.id = a.student_id
      where ${sql.join(conditions, sql` and `)}
      order by a.id
      ${filter.limit ? sql`limit ${filter.limit}` : sql``}
    `.execute(this.db);
    return result.rows;
  }

  /** The student's finished attempts, newest first (to explain why a plan is not available). */
  async attemptFacts(studentId: string, attemptId?: string): Promise<AttemptFacts[]> {
    const result = await sql<AttemptFacts>`
      select a.id as attempt_id, a.student_id, l.sequence as level_sequence,
             r.status as result_status, r.outcome, ev.qualification_status
      from exam_attempts a
      join exams e on e.id = a.exam_id
      join exam_levels l on l.id = e.exam_level_id
      left join results r on r.attempt_id = a.id
      left join exam_evaluations ev on ev.attempt_id = a.id and ev.is_active and ev.status = 'COMPLETED'
      where a.student_id = ${studentId}
        and a.status in ('SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED')
        ${attemptId ? sql`and a.id = ${attemptId}` : sql``}
      order by a.submitted_at desc nulls last, a.id
      limit 20
    `.execute(this.db);
    return result.rows;
  }

  /** The student qualified in a Level 1 result published after `after` (a newer attempt). */
  async hasLaterQualification(
    studentId: string,
    examLevelId: string,
    attemptId: string,
    after: Date,
  ): Promise<boolean> {
    const result = await sql<{ found: number }>`
      select 1 as found
      from exam_evaluations ev
      join results r on r.attempt_id = ev.attempt_id and r.status = 'PUBLISHED'
      join exams e on e.id = ev.exam_id
      where ev.student_id = ${studentId} and ev.attempt_id <> ${attemptId}
        and ev.is_active and ev.status = 'COMPLETED' and ev.qualification_status = 'QUALIFIED'
        and e.exam_level_id = ${examLevelId} and r.published_at > ${after}
      limit 1
    `.execute(this.db);
    return result.rows.length > 0;
  }

  /** The attempt of this student, when it exists (ownership check). */
  async ownAttempt(studentId: string, attemptId: string): Promise<boolean> {
    const result = await sql<{ id: string }>`
      select id from exam_attempts where id = ${attemptId} and student_id = ${studentId}
    `.execute(this.db);
    return result.rows.length > 0;
  }

  async student(userId: string): Promise<StudentRow | undefined> {
    const result = await sql<StudentRow>`
      select sp.user_id, sp.organization_id, sp.school_id, sp.category_id, sp.full_name,
             u.status as account_status
      from student_profiles sp join users u on u.id = sp.user_id
      where sp.user_id = ${userId}
    `.execute(this.db);
    return result.rows[0];
  }

  async activeEvaluationId(attemptId: string): Promise<string | undefined> {
    const result = await sql<{ id: string }>`
      select id from exam_evaluations
      where attempt_id = ${attemptId} and is_active and status = 'COMPLETED'
    `.execute(this.db);
    return result.rows[0]?.id;
  }

  /** The evaluation's sections as stored: name and percentage. */
  async sectionScores(evaluationId: string) {
    const result = await sql<{ name: string; percentage: string; position: number }>`
      select section_name as name, percentage::text as percentage, section_position as position
      from exam_evaluation_sections where evaluation_id = ${evaluationId}
      order by section_position
    `.execute(this.db);
    return result.rows;
  }

  /**
   * Per topic and section of the evaluation: the marks earned (negative marking as stored) over
   * the questions' marks. Questions without a topic are left out.
   */
  async topicScores(evaluationId: string) {
    const result = await sql<{
      section_name: string;
      topic_name: string;
      earned: string;
      total: string;
      correct: number;
      incorrect: number;
      unanswered: number;
    }>`
      select s.section_name, min(btrim(q.topic)) as topic_name,
             coalesce(sum(eq.final_marks), 0)::text as earned,
             coalesce(sum(q.default_marks), 0)::text as total,
             (count(*) filter (where eq.is_correct is true))::int as correct,
             (count(*) filter (where eq.is_correct is false))::int as incorrect,
             (count(*) filter (where eq.is_correct is null))::int as unanswered
      from exam_evaluation_questions eq
      join questions q on q.id = eq.question_id
      join exam_evaluation_sections s
        on s.evaluation_id = eq.evaluation_id and s.section_position = eq.section_position
      where eq.evaluation_id = ${evaluationId} and q.topic is not null and btrim(q.topic) <> ''
      group by s.section_name, lower(btrim(q.topic))
      order by s.section_name, lower(btrim(q.topic))
    `.execute(this.db);
    return result.rows;
  }

  /** The topic names the section's questions carried in this evaluation (for section practice). */
  async sectionTopicNames(evaluationId: string, sectionName: string): Promise<string[]> {
    const result = await sql<{ topic: string }>`
      select distinct btrim(q.topic) as topic
      from exam_evaluation_questions eq
      join questions q on q.id = eq.question_id
      join exam_evaluation_sections s
        on s.evaluation_id = eq.evaluation_id and s.section_position = eq.section_position
      where eq.evaluation_id = ${evaluationId} and lower(btrim(s.section_name)) = ${sectionName
        .trim()
        .toLowerCase()}
        and q.topic is not null and btrim(q.topic) <> ''
    `.execute(this.db);
    return result.rows.map((row) => row.topic);
  }

  /** A Level 1 exam of the student's category they may still register for, soonest first. */
  async nextLevelOneExam(studentId: string, organizationId: string, categoryId: string, now: Date) {
    const result = await sql<{ id: string; starts_at: Date | null }>`
      select e.id, e.starts_at
      from exams e join exam_levels l on l.id = e.exam_level_id
      where e.organization_id = ${organizationId} and e.category_id = ${categoryId}
        and l.sequence = 1 and e.status = 'PUBLISHED' and e.cancelled_at is null
        and (e.ends_at is null or e.ends_at > ${now})
        and (e.registration_closes_at is null or e.registration_closes_at > ${now})
        and (select count(*) from exam_attempts a
             where a.exam_id = e.id and a.student_id = ${studentId}
               and a.status in ('SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED', 'IN_PROGRESS'))
            < e.max_attempts
      order by e.starts_at nulls last, e.id
      limit 1
    `.execute(this.db);
    return result.rows[0];
  }

  // --- plans ---------------------------------------------------------------------------------------

  /** Serializes plan creation and supersession for one student (released at commit). */
  async lockStudent(studentId: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`improvement-plan:${studentId}`}, 0))`.execute(
      this.db,
    );
  }

  async planByAttempt(studentId: string, attemptId: string): Promise<PlanRow | undefined> {
    const result = await sql<PlanRow>`
      select ${PLAN_COLUMNS}
      from student_improvement_plans p join exams e on e.id = p.source_exam_id
      where p.student_id = ${studentId} and p.source_attempt_id = ${attemptId}
    `.execute(this.db);
    return result.rows[0];
  }

  /** An own plan by id, or the default: the ACTIVE one, else the newest. */
  async planOf(studentId: string, planId?: string): Promise<PlanRow | undefined> {
    const result = await sql<PlanRow>`
      select ${PLAN_COLUMNS}
      from student_improvement_plans p join exams e on e.id = p.source_exam_id
      where p.student_id = ${studentId} ${planId ? sql`and p.id = ${planId}` : sql``}
      order by (p.status = 'ACTIVE') desc, p.generated_at desc, p.id
      limit 1
    `.execute(this.db);
    return result.rows[0];
  }

  async plansOf(studentId: string): Promise<PlanRow[]> {
    const result = await sql<PlanRow>`
      select ${PLAN_COLUMNS}
      from student_improvement_plans p join exams e on e.id = p.source_exam_id
      where p.student_id = ${studentId}
      order by p.generated_at desc, p.id
    `.execute(this.db);
    return result.rows;
  }

  /** The plan row, locked for the rest of the transaction. */
  async lockPlan(planId: string): Promise<PlanRow | undefined> {
    const result = await sql<PlanRow>`
      select ${PLAN_COLUMNS}
      from student_improvement_plans p join exams e on e.id = p.source_exam_id
      where p.id = ${planId}
      for update of p
    `.execute(this.db);
    return result.rows[0];
  }

  async planVersion(studentId: string, examLevelId: string): Promise<number> {
    const result = await sql<{ next: number }>`
      select (count(*) + 1)::int as next from student_improvement_plans
      where student_id = ${studentId} and exam_level_id = ${examLevelId}
    `.execute(this.db);
    return result.rows[0]?.next ?? 1;
  }

  /** Marks the student's ACTIVE plans of the level SUPERSEDED; returns their ids. */
  async supersedeActive(
    studentId: string,
    examLevelId: string,
    note: string | null,
  ): Promise<string[]> {
    const result = await sql<{ id: string }>`
      update student_improvement_plans
      set status = 'SUPERSEDED', superseded_at = now(), note = ${note}
      where student_id = ${studentId} and exam_level_id = ${examLevelId} and status = 'ACTIVE'
      returning id
    `.execute(this.db);
    return result.rows.map((row) => row.id);
  }

  /** Inserts the plan; null when the student already has one for the source attempt. */
  async insertPlan(values: NewPlan): Promise<string | null> {
    const result = await sql<{ id: string }>`
      insert into student_improvement_plans
        (organization_id, student_id, source_attempt_id, source_exam_id, exam_level_id,
         plan_version, overall_score, target_score, strengths, config_snapshot,
         source_published_at)
      values (${values.organizationId}, ${values.studentId}, ${values.sourceAttemptId},
        ${values.sourceExamId}, ${values.examLevelId}, ${values.planVersion},
        ${values.overallScore}, ${values.targetScore}, ${JSON.stringify(values.strengths)}::jsonb,
        ${JSON.stringify(values.configSnapshot)}::jsonb, ${values.sourcePublishedAt})
      on conflict (student_id, source_attempt_id) do nothing
      returning id
    `.execute(this.db);
    return result.rows[0]?.id ?? null;
  }

  async setPlanStatus(
    planId: string,
    status: PlanStatus,
    extra: { note?: string | null } = {},
  ): Promise<void> {
    await sql`
      update student_improvement_plans
      set status = ${status}, note = coalesce(${extra.note ?? null}, note),
          completed_at = case when ${status} = 'COMPLETED' then now() else completed_at end,
          superseded_at = case when ${status} = 'SUPERSEDED' then now() else superseded_at end,
          cancelled_at = case when ${status} = 'CANCELLED' then now() else cancelled_at end
      where id = ${planId}
    `.execute(this.db);
  }

  /** CANCELLED plan of the attempt back to ACTIVE (a re-evaluation made it NOT_QUALIFIED again). */
  async reactivate(planId: string): Promise<boolean> {
    const result = await sql`
      update student_improvement_plans
      set status = 'ACTIVE', cancelled_at = null, note = null
      where id = ${planId} and status = 'CANCELLED'
        and not exists (
          select 1 from student_improvement_plans o
          where o.student_id = student_improvement_plans.student_id
            and o.exam_level_id = student_improvement_plans.exam_level_id and o.status = 'ACTIVE')
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  /**
   * ACTIVE plans whose source attempt is now QUALIFIED (re-evaluation, ranking): they are
   * CANCELLED with history kept. Returns their ids.
   */
  async cancelQualified(filter: { attemptId?: string; examId?: string }): Promise<string[]> {
    const result = await sql<{ id: string }>`
      update student_improvement_plans p
      set status = 'CANCELLED', cancelled_at = now(),
          note = 'Your result was updated and you qualified, so this plan is no longer needed.'
      where p.status = 'ACTIVE'
        ${filter.attemptId ? sql`and p.source_attempt_id = ${filter.attemptId}` : sql``}
        ${filter.examId ? sql`and p.source_exam_id = ${filter.examId}` : sql``}
        and exists (
          select 1 from exam_evaluations ev
          where ev.attempt_id = p.source_attempt_id and ev.is_active and ev.status = 'COMPLETED'
            and ev.qualification_status = 'QUALIFIED')
      returning p.id
    `.execute(this.db);
    return result.rows.map((row) => row.id);
  }

  /**
   * ACTIVE plans of a student who later qualified in a newer Level 1 result: SUPERSEDED with a
   * note (decision 12). Returns their ids.
   */
  async supersedeByLaterQualification(filter: { studentId?: string }): Promise<string[]> {
    const result = await sql<{ id: string }>`
      update student_improvement_plans p
      set status = 'SUPERSEDED', superseded_at = now(),
          note = 'You qualified in a later attempt, so this plan is complete.'
      where p.status = 'ACTIVE'
        ${filter.studentId ? sql`and p.student_id = ${filter.studentId}` : sql``}
        and exists (
          select 1
          from exam_evaluations ev
          join results r on r.attempt_id = ev.attempt_id and r.status = 'PUBLISHED'
          join exams e on e.id = ev.exam_id
          where ev.student_id = p.student_id and ev.attempt_id <> p.source_attempt_id
            and ev.is_active and ev.status = 'COMPLETED' and ev.qualification_status = 'QUALIFIED'
            and e.exam_level_id = p.exam_level_id
            and r.published_at > coalesce(p.source_published_at, p.generated_at))
      returning p.id
    `.execute(this.db);
    return result.rows.map((row) => row.id);
  }

  async touchRefresh(
    planId: string,
    values: { revision: number; progressCount: number; completedMaterials: number; now: Date },
  ): Promise<void> {
    await sql`
      update student_improvement_plans
      set last_refreshed_at = ${values.now}, revision = ${values.revision},
          refresh_progress_count = ${values.progressCount},
          refresh_completed_materials = ${values.completedMaterials}
      where id = ${planId}
    `.execute(this.db);
  }

  async insertSnapshot(planId: string, revision: number, payload: unknown): Promise<void> {
    await sql`
      insert into student_improvement_plan_snapshots (plan_id, revision, payload)
      values (${planId}, ${revision}, ${JSON.stringify(payload)}::jsonb)
      on conflict (plan_id, revision) do nothing
    `.execute(this.db);
  }

  // --- notifications -------------------------------------------------------------------------------

  /** Claims the one "plan ready" notification: true only for the caller that sets `notified_at`. */
  async claimReadyNotification(planId: string, now: Date): Promise<boolean> {
    const result = await sql`
      update student_improvement_plans set notified_at = ${now}
      where id = ${planId} and notified_at is null and status = 'ACTIVE'
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  async claimMilestone(planId: string, milestone: 50 | 100): Promise<boolean> {
    const result = await sql`
      update student_improvement_plans set milestone_notified = ${milestone}
      where id = ${planId} and milestone_notified < ${milestone}
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  async unnotifiedPlans(limit: number): Promise<{ id: string; student_id: string }[]> {
    const result = await sql<{ id: string; student_id: string }>`
      select id, student_id from student_improvement_plans
      where notified_at is null and status = 'ACTIVE'
      order by generated_at limit ${limit}
    `.execute(this.db);
    return result.rows;
  }

  /** ACTIVE plans with evaluated practice attempts not yet counted (swept lazily). */
  async plansWithUnsyncedProgress(limit: number): Promise<{ id: string; student_id: string }[]> {
    const result = await sql<{ id: string; student_id: string }>`
      select distinct p.id, p.student_id
      from student_improvement_plans p
      join improvement_plan_practice_tests t on t.plan_id = p.id
      join practice_attempts pa on pa.improvement_test_id = t.id
      where p.status = 'ACTIVE' and pa.status = 'COMPLETED' and pa.score_percentage is not null
        and not exists (select 1 from student_practice_progress sp where sp.attempt_id = pa.id)
      limit ${limit}
    `.execute(this.db);
    return result.rows;
  }

  // --- topics --------------------------------------------------------------------------------------

  async insertTopics(topics: readonly NewTopic[]): Promise<TopicRow[]> {
    if (topics.length === 0) return [];
    const result = await sql<TopicRow>`
      insert into student_improvement_topics
        (plan_id, source_key, section_id, topic_id, section_name, topic_name, is_section_level,
         previous_score, priority, sort_order)
      values ${sql.join(
        topics.map(
          (topic) => sql`(${topic.planId}, ${topic.sourceKey}, ${topic.sectionId}, ${topic.topicId},
            ${topic.sectionName}, ${topic.topicName}, ${topic.isSectionLevel},
            ${topic.previousScore}, ${topic.priority}, ${topic.sortOrder})`,
        ),
      )}
      on conflict (plan_id, source_key) do nothing
      returning id, plan_id, source_key, section_id, topic_id, section_name, topic_name,
        is_section_level, previous_score::text as previous_score,
        current_score::text as current_score, priority, status, sort_order
    `.execute(this.db);
    return result.rows;
  }

  async topicsOf(planId: string): Promise<TopicRow[]> {
    const result = await sql<TopicRow>`
      select id, plan_id, source_key, section_id, topic_id, section_name, topic_name,
             is_section_level, previous_score::text as previous_score,
             current_score::text as current_score, priority, status, sort_order
      from student_improvement_topics where plan_id = ${planId}
      order by sort_order, id
    `.execute(this.db);
    return result.rows;
  }

  async updateTopic(
    id: string,
    values: { priority: TopicPriority; status: TopicStatus; currentScore: number | null },
  ): Promise<void> {
    await sql`
      update student_improvement_topics
      set priority = ${values.priority}, status = ${values.status},
          current_score = ${values.currentScore},
          achieved_at = case when ${values.status} = 'ACHIEVED' then coalesce(achieved_at, now())
                             else achieved_at end
      where id = ${id}
    `.execute(this.db);
  }

  // --- materials -----------------------------------------------------------------------------------

  async insertMaterials(
    rows: readonly {
      planId: string;
      topicRowId: string;
      materialId: string;
      priority: number;
      reason: string;
    }[],
  ): Promise<number> {
    if (rows.length === 0) return 0;
    const result = await sql`
      insert into improvement_plan_materials
        (plan_id, topic_row_id, material_id, recommendation_priority, recommendation_reason)
      values ${sql.join(
        rows.map(
          (row) =>
            sql`(${row.planId}, ${row.topicRowId}, ${row.materialId}, ${row.priority}, ${row.reason})`,
        ),
      )}
      on conflict (plan_id, material_id) do nothing
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }

  async materialsOf(planId: string): Promise<MaterialRow[]> {
    const result = await sql<MaterialRow>`
      select id, plan_id, topic_row_id, material_id, recommendation_priority,
             recommendation_reason, status, created_at
      from improvement_plan_materials where plan_id = ${planId}
      order by recommendation_priority, id
    `.execute(this.db);
    return result.rows;
  }

  async materialOfPlan(planId: string, materialId: string): Promise<MaterialRow | undefined> {
    const result = await sql<MaterialRow>`
      select id, plan_id, topic_row_id, material_id, recommendation_priority,
             recommendation_reason, status, created_at
      from improvement_plan_materials where plan_id = ${planId} and material_id = ${materialId}
    `.execute(this.db);
    return result.rows[0];
  }

  async setMaterialStatus(id: string, status: MaterialStatus): Promise<void> {
    await sql`update improvement_plan_materials set status = ${status} where id = ${id}`.execute(
      this.db,
    );
  }

  /** The highest recommendation priority number in the plan (the next one follows it). */
  async lastMaterialPriority(planId: string): Promise<number> {
    const result = await sql<{ last: number }>`
      select coalesce(max(recommendation_priority), 0)::int as last
      from improvement_plan_materials where plan_id = ${planId}
    `.execute(this.db);
    return result.rows[0]?.last ?? 0;
  }

  // --- activity ------------------------------------------------------------------------------------

  async activitiesOf(planId: string): Promise<ActivityRow[]> {
    const result = await sql<ActivityRow>`
      select id, material_id, plan_id, activity_type, progress_percentage::int as progress_percentage,
             opened_at, started_at, completed_at
      from student_material_activity where plan_id = ${planId}
    `.execute(this.db);
    return result.rows;
  }

  /** The activity row, locked (the student's own, for this plan and material). */
  async lockActivity(
    studentId: string,
    planId: string,
    materialId: string,
  ): Promise<ActivityRow | undefined> {
    const result = await sql<ActivityRow>`
      select id, material_id, plan_id, activity_type, progress_percentage::int as progress_percentage,
             opened_at, started_at, completed_at
      from student_material_activity
      where student_id = ${studentId} and plan_id = ${planId} and material_id = ${materialId}
      for update
    `.execute(this.db);
    return result.rows[0];
  }

  async saveActivity(
    studentId: string,
    planId: string,
    materialId: string,
    values: {
      type: ActivityType;
      progress: number;
      openedAt: Date | null;
      startedAt: Date | null;
      completedAt: Date | null;
    },
  ): Promise<void> {
    await sql`
      insert into student_material_activity
        (student_id, material_id, plan_id, activity_type, progress_percentage, opened_at,
         started_at, completed_at)
      values (${studentId}, ${materialId}, ${planId}, ${values.type}, ${values.progress},
        ${values.openedAt}, ${values.startedAt}, ${values.completedAt})
      on conflict (student_id, material_id, plan_id) do update
      set activity_type = excluded.activity_type,
          progress_percentage = greatest(student_material_activity.progress_percentage,
                                         excluded.progress_percentage),
          opened_at = coalesce(student_material_activity.opened_at, excluded.opened_at),
          started_at = coalesce(student_material_activity.started_at, excluded.started_at),
          completed_at = coalesce(student_material_activity.completed_at, excluded.completed_at)
    `.execute(this.db);
  }

  // --- practice tests ------------------------------------------------------------------------------

  async insertTest(values: NewTest): Promise<string | null> {
    const result = await sql<{ id: string }>`
      insert into improvement_plan_practice_tests
        (plan_id, topic_row_id, title, difficulty, scope, pool_filter, question_count,
         duration_minutes, recommendation_priority)
      values (${values.planId}, ${values.topicRowId}, ${values.title}, ${values.difficulty},
        ${values.scope}, ${JSON.stringify(values.poolFilter)}::jsonb, ${values.questionCount},
        ${values.durationMinutes}, ${values.recommendationPriority})
      on conflict (plan_id, topic_row_id, difficulty) do nothing
      returning id
    `.execute(this.db);
    return result.rows[0]?.id ?? null;
  }

  async testsOf(planId: string): Promise<TestRow[]> {
    const result = await sql<TestRow>`
      select id, plan_id, topic_row_id, title, difficulty, scope, pool_filter, question_count,
             duration_minutes, recommendation_priority, status, completed_at
      from improvement_plan_practice_tests where plan_id = ${planId}
      order by recommendation_priority, id
    `.execute(this.db);
    return result.rows;
  }

  /** A plan test of one of the student's own plans (anyone else's is not found). */
  async ownTest(studentId: string, testId: string) {
    const result = await sql<TestRow & { plan_status: PlanStatus; student_id: string }>`
      select t.id, t.plan_id, t.topic_row_id, t.title, t.difficulty, t.scope, t.pool_filter,
             t.question_count, t.duration_minutes, t.recommendation_priority, t.status,
             t.completed_at, p.status as plan_status, p.student_id
      from improvement_plan_practice_tests t
      join student_improvement_plans p on p.id = t.plan_id
      where t.id = ${testId} and p.student_id = ${studentId}
    `.execute(this.db);
    return result.rows[0];
  }

  async setTestStatus(id: string, status: PracticeStatus): Promise<void> {
    await sql`update improvement_plan_practice_tests set status = ${status} where id = ${id}`.execute(
      this.db,
    );
  }

  async lastTestPriority(planId: string): Promise<number> {
    const result = await sql<{ last: number }>`
      select coalesce(max(recommendation_priority), 0)::int as last
      from improvement_plan_practice_tests where plan_id = ${planId}
    `.execute(this.db);
    return result.rows[0]?.last ?? 0;
  }

  // --- practice progress ---------------------------------------------------------------------------

  /**
   * Records the student's completed, evaluated practice attempts of plan tests (page visits never
   * count) and completes the tests they belong to. Returns how many attempts are new.
   */
  async syncProgress(studentId: string): Promise<number> {
    const inserted = await sql`
      insert into student_practice_progress
        (student_id, practice_test_id, attempt_id, plan_id, topic_row_id, score, percentage,
         completed_at)
      select pa.student_id, t.id, pa.id, t.plan_id, t.topic_row_id, coalesce(pa.score, 0),
             least(100, greatest(0, pa.score_percentage)), pa.completed_at
      from practice_attempts pa
      join improvement_plan_practice_tests t on t.id = pa.improvement_test_id
      where pa.student_id = ${studentId} and pa.status = 'COMPLETED'
        and pa.score_percentage is not null and pa.completed_at is not null
      on conflict (attempt_id) do nothing
    `.execute(this.db);
    const added = Number(inserted.numAffectedRows ?? 0);
    if (added > 0) {
      await sql`
        update improvement_plan_practice_tests t
        set status = 'COMPLETED',
            completed_at = (select min(sp.completed_at) from student_practice_progress sp
                            where sp.practice_test_id = t.id)
        where t.status <> 'COMPLETED' and exists (
          select 1 from student_practice_progress sp
          where sp.practice_test_id = t.id and sp.student_id = ${studentId})
      `.execute(this.db);
    }
    return added;
  }

  async progressOf(planId: string): Promise<ProgressRow[]> {
    const result = await sql<ProgressRow>`
      select id, practice_test_id, attempt_id, topic_row_id, percentage::text as percentage,
             score::text as score, completed_at
      from student_practice_progress where plan_id = ${planId}
      order by completed_at, id
    `.execute(this.db);
    return result.rows;
  }
}
