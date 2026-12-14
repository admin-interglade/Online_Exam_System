import { type Insertable, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { SeenQuestions } from './reattempt.selection.js';
import type { ExamReattemptRulesTable } from './reattempt.tables.js';

/** Attempt statuses that mean the sitting is over (a disqualified attempt counts). */
export const FINALIZED_STATUSES = [
  'SUBMITTED',
  'AUTO_SUBMITTED',
  'FORCED_SUBMITTED',
  'DISQUALIFIED',
] as const;
const FINALIZED = sql.join(FINALIZED_STATUSES.map((status) => sql.lit(status)));

export interface StudentRow {
  user_id: string;
  organization_id: string;
  school_id: string | null;
  category_id: string | null;
  full_name: string;
}

export interface ExamRow {
  id: string;
  organization_id: string;
  category_id: string;
  exam_level_id: string;
  title: string;
  status: string;
  cancelled_at: Date | null;
  starts_at: Date | null;
  ends_at: Date | null;
  registration_opens_at: Date | null;
  registration_closes_at: Date | null;
  currency: string;
  level_sequence: number;
}

export interface FinalizedAttemptRow {
  attempt_id: string;
  exam_id: string;
  exam_name: string;
  attempt_status: string;
  finished_at: Date;
  result_status: string | null;
  result_outcome: string | null;
  qualification_status: string | null;
  percentage: string | null;
}

export interface UnfinishedRegistrationRow {
  id: string;
  exam_id: string;
  status: 'PENDING_PAYMENT' | 'CONFIRMED';
  registration_type: 'INITIAL' | 'REATTEMPT';
}

export interface CycleRow {
  id: string;
  title: string;
  starts_at: Date;
  registration_opens_at: Date | null;
  registration_closes_at: Date | null;
  currency: string;
}

export interface RegistrationRow {
  id: string;
  organization_id: string;
  school_id: string | null;
  exam_id: string;
  student_id: string;
  status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';
  registration_type: 'INITIAL' | 'REATTEMPT';
  attempt_number: number;
  reattempt_rule_id: string | null;
  idempotency_key: string | null;
  exam_title: string;
  created_at: Date;
  confirmed_at: Date | null;
}

export interface HistoryRow {
  registration_id: string;
  attempt_number: number;
  exam_id: string;
  exam_name: string;
  registration_status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';
  attempt_id: string | null;
  attempt_status: string | null;
  attempt_at: Date | null;
  result_status: string | null;
  result_outcome: string | null;
  qualification_status: string | null;
  score: string | null;
  percentage: string | null;
  rank: number | null;
}

const REGISTRATION_COLUMNS = sql`
  r.id, r.organization_id, r.school_id, r.exam_id, r.student_id, r.status, r.registration_type,
  r.attempt_number, r.reattempt_rule_id, r.idempotency_key, e.title as exam_title, r.created_at,
  r.confirmed_at
`;

/**
 * Data access of the re-attempt module. Every student query takes the student id from the
 * session; rules and grants are scoped by organization. No business rules live here.
 */
export class ReattemptRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- student, exams and locks --------------------------------------------------------------

  findStudent(userId: string) {
    return this.db
      .selectFrom('student_profiles')
      .select(['user_id', 'organization_id', 'school_id', 'category_id', 'full_name'])
      .where('user_id', '=', userId)
      .executeTakeFirst();
  }

  /** The organization's Level 1: the exam level with sequence 1. */
  levelOne(organizationId: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'name'])
      .where('organization_id', '=', organizationId)
      .where('sequence', '=', 1)
      .executeTakeFirst();
  }

  async findExam(organizationId: string, examId: string): Promise<ExamRow | undefined> {
    const result = await sql<ExamRow>`
      select e.id, e.organization_id, e.category_id, e.exam_level_id, e.title, e.status,
             e.cancelled_at, e.starts_at, e.ends_at, e.registration_opens_at,
             e.registration_closes_at, e.currency, l.sequence as level_sequence
      from exams e join exam_levels l on l.id = e.exam_level_id
      where e.id = ${examId} and e.organization_id = ${organizationId}
    `.execute(this.db);
    return result.rows[0];
  }

  /** Serializes the registrations of one student at one level (released at commit). */
  async lockStudentLevel(studentId: string, levelId: string): Promise<void> {
    await sql`
      select pg_advisory_xact_lock(hashtextextended(${`reattempt:${studentId}:${levelId}`}, 0))
    `.execute(this.db);
  }

  /** Serializes the versioning of one rule scope (released at commit). */
  async lockRuleScope(organizationId: string, levelId: string, examId: string | null) {
    await sql`
      select pg_advisory_xact_lock(
        hashtextextended(${`reattempt-rule:${organizationId}:${levelId}:${examId ?? ''}`}, 0))
    `.execute(this.db);
  }

  // --- rules -----------------------------------------------------------------------------------

  /** The active rule of a scope: the exam's own row, or (examId null) the level's. */
  activeRule(organizationId: string, levelId: string, examId: string | null) {
    let query = this.db
      .selectFrom('exam_reattempt_rules')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('exam_level_id', '=', levelId)
      .where('effective_to', 'is', null);
    query = examId ? query.where('exam_id', '=', examId) : query.where('exam_id', 'is', null);
    return query.executeTakeFirst();
  }

  /** Every version of a scope, newest first. */
  ruleVersions(organizationId: string, levelId: string, examId: string | null) {
    let query = this.db
      .selectFrom('exam_reattempt_rules')
      .selectAll()
      .where('organization_id', '=', organizationId)
      .where('exam_level_id', '=', levelId);
    query = examId ? query.where('exam_id', '=', examId) : query.where('exam_id', 'is', null);
    return query.orderBy('version', 'desc').execute();
  }

  ruleById(id: string) {
    return this.db
      .selectFrom('exam_reattempt_rules')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
  }

  async latestRuleVersion(
    organizationId: string,
    levelId: string,
    examId: string | null,
  ): Promise<number> {
    let query = this.db
      .selectFrom('exam_reattempt_rules')
      .select((eb) => eb.fn.max<number | null>('version').as('version'))
      .where('organization_id', '=', organizationId)
      .where('exam_level_id', '=', levelId);
    query = examId ? query.where('exam_id', '=', examId) : query.where('exam_id', 'is', null);
    const row = await query.executeTakeFirst();
    return row?.version ?? 0;
  }

  async closeRule(id: string, at: Date): Promise<void> {
    await this.db
      .updateTable('exam_reattempt_rules')
      .set({ effective_to: at })
      .where('id', '=', id)
      .execute();
  }

  insertRule(values: Insertable<ExamReattemptRulesTable>) {
    return this.db
      .insertInto('exam_reattempt_rules')
      .values(values)
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  // --- grants ----------------------------------------------------------------------------------

  /** A student of the organization, or undefined (another organization's student is "not found"). */
  async studentOfOrganization(studentId: string, organizationId: string) {
    return this.db
      .selectFrom('student_profiles')
      .select('user_id')
      .where('user_id', '=', studentId)
      .where('organization_id', '=', organizationId)
      .executeTakeFirst();
  }

  activeGrant(studentId: string, levelId: string) {
    return this.db
      .selectFrom('exam_reattempt_grants')
      .selectAll()
      .where('student_id', '=', studentId)
      .where('exam_level_id', '=', levelId)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
  }

  insertGrant(values: {
    organizationId: string;
    studentId: string;
    levelId: string;
    grantedBy: string;
    reason: string;
  }) {
    return this.db
      .insertInto('exam_reattempt_grants')
      .values({
        organization_id: values.organizationId,
        student_id: values.studentId,
        exam_level_id: values.levelId,
        granted_by: values.grantedBy,
        reason: values.reason,
        revoked_at: null,
        revoked_by: null,
        revoke_reason: null,
      })
      .onConflict((conflict) =>
        conflict
          .columns(['student_id', 'exam_level_id'])
          .where('revoked_at', 'is', null)
          .doNothing(),
      )
      .returningAll()
      .executeTakeFirst();
  }

  revokeGrant(id: string, by: string, reason: string, at: Date) {
    return this.db
      .updateTable('exam_reattempt_grants')
      .set({ revoked_at: at, revoked_by: by, revoke_reason: reason })
      .where('id', '=', id)
      .where('revoked_at', 'is', null)
      .returningAll()
      .executeTakeFirst();
  }

  // --- eligibility facts -----------------------------------------------------------------------

  /** The student's finished Level 1 attempts with what their result says, oldest first. */
  async finalizedAttempts(studentId: string, levelId: string): Promise<FinalizedAttemptRow[]> {
    const result = await sql<FinalizedAttemptRow>`
      select a.id as attempt_id, a.exam_id, e.title as exam_name, a.status as attempt_status,
             coalesce(a.submitted_at, a.updated_at) as finished_at,
             r.status as result_status, r.outcome as result_outcome,
             ev.qualification_status, r.percentage::text as percentage
      from exam_attempts a
      join exams e on e.id = a.exam_id
      left join results r on r.attempt_id = a.id
      left join exam_evaluations ev
        on ev.attempt_id = a.id and ev.is_active and ev.status = 'COMPLETED'
      where a.student_id = ${studentId} and e.exam_level_id = ${levelId}
        and a.status in (${FINALIZED})
      order by coalesce(a.submitted_at, a.updated_at), a.id
    `.execute(this.db);
    return result.rows;
  }

  /** Registrations (not cancelled) of the level whose exam the student has not finished. */
  async unfinishedRegistrations(
    studentId: string,
    levelId: string,
  ): Promise<UnfinishedRegistrationRow[]> {
    const result = await sql<UnfinishedRegistrationRow>`
      select r.id, r.exam_id, r.status, r.registration_type
      from exam_registrations r
      where r.student_id = ${studentId} and r.exam_level_id = ${levelId}
        and r.status <> 'CANCELLED'
        and not exists (
          select 1 from exam_attempts a
          where a.student_id = r.student_id and a.exam_id = r.exam_id
            and a.status in (${FINALIZED}))
      order by r.attempt_number
    `.execute(this.db);
    return result.rows;
  }

  /** Upcoming published exams of the category that the student has no registration for. */
  async cycleCandidates(
    organizationId: string,
    categoryId: string,
    levelId: string,
    studentId: string,
    now: Date,
  ): Promise<CycleRow[]> {
    const result = await sql<CycleRow>`
      select e.id, e.title, e.starts_at, e.registration_opens_at, e.registration_closes_at,
             e.currency
      from exams e
      where e.organization_id = ${organizationId} and e.category_id = ${categoryId}
        and e.exam_level_id = ${levelId} and e.status = 'PUBLISHED' and e.cancelled_at is null
        and e.starts_at is not null and e.starts_at > ${now}
        and not exists (
          select 1 from exam_registrations r
          where r.exam_id = e.id and r.student_id = ${studentId})
      order by e.starts_at, e.id
    `.execute(this.db);
    return result.rows;
  }

  // --- registrations ---------------------------------------------------------------------------

  async registrationOfExam(
    studentId: string,
    examId: string,
  ): Promise<RegistrationRow | undefined> {
    const result = await sql<RegistrationRow>`
      select ${REGISTRATION_COLUMNS}
      from exam_registrations r join exams e on e.id = r.exam_id
      where r.student_id = ${studentId} and r.exam_id = ${examId}
    `.execute(this.db);
    return result.rows[0];
  }

  async registrationByKey(studentId: string, key: string): Promise<RegistrationRow | undefined> {
    const result = await sql<RegistrationRow>`
      select ${REGISTRATION_COLUMNS}
      from exam_registrations r join exams e on e.id = r.exam_id
      where r.student_id = ${studentId} and r.idempotency_key = ${key}
    `.execute(this.db);
    return result.rows[0];
  }

  async registrationById(studentId: string, id: string): Promise<RegistrationRow | undefined> {
    const result = await sql<RegistrationRow>`
      select ${REGISTRATION_COLUMNS}
      from exam_registrations r join exams e on e.id = r.exam_id
      where r.student_id = ${studentId} and r.id = ${id}
    `.execute(this.db);
    return result.rows[0];
  }

  /** `1 + max(attempt number of the active registrations)` for the student at the level. */
  async nextAttemptNumber(studentId: string, levelId: string): Promise<number> {
    const result = await sql<{ next: number }>`
      select coalesce(max(attempt_number), 0) + 1 as next
      from exam_registrations
      where student_id = ${studentId} and exam_level_id = ${levelId} and status <> 'CANCELLED'
    `.execute(this.db);
    return result.rows[0]?.next ?? 1;
  }

  async insertRegistration(values: {
    organizationId: string;
    schoolId: string | null;
    examId: string;
    studentId: string;
    levelId: string;
    attemptNumber: number;
    ruleId: string | null;
    idempotencyKey: string | null;
    confirmed: boolean;
    now: Date;
  }): Promise<string> {
    const row = await this.db
      .insertInto('exam_registrations')
      .values({
        organization_id: values.organizationId,
        school_id: values.schoolId,
        exam_id: values.examId,
        student_id: values.studentId,
        status: values.confirmed ? 'CONFIRMED' : 'PENDING_PAYMENT',
        confirmed_at: values.confirmed ? values.now : null,
        exam_level_id: values.levelId,
        attempt_number: values.attemptNumber,
        registration_type: 'REATTEMPT',
        reattempt_rule_id: values.ruleId,
        idempotency_key: values.idempotencyKey,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  /** The newest payment of a registration (any status), or undefined. */
  latestPayment(registrationId: string) {
    return this.db
      .selectFrom('payments')
      .select(['id', 'status', 'amount', 'currency'])
      .where('exam_registration_id', '=', registrationId)
      .where('purpose', '=', 'EXAM_FEE')
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  /** Whether the student has a finished attempt of the exam. */
  async examCompleted(studentId: string, examId: string): Promise<boolean> {
    const result = await sql<{ found: number }>`
      select 1 as found from exam_attempts
      where student_id = ${studentId} and exam_id = ${examId} and status in (${FINALIZED})
      limit 1
    `.execute(this.db);
    return result.rows.length > 0;
  }

  // --- history ---------------------------------------------------------------------------------

  /** One row per Level 1 registration (ascending attempt number) with its latest attempt. */
  async history(studentId: string, levelId: string): Promise<HistoryRow[]> {
    const result = await sql<HistoryRow>`
      select r.id as registration_id, r.attempt_number, r.exam_id, e.title as exam_name,
             r.status as registration_status, a.id as attempt_id, a.status as attempt_status,
             coalesce(a.submitted_at, a.started_at) as attempt_at,
             res.status as result_status, res.outcome as result_outcome,
             ev.qualification_status, res.marks_obtained::text as score,
             res.percentage::text as percentage, rk.overall_rank as rank
      from exam_registrations r
      join exams e on e.id = r.exam_id
      left join lateral (
        select x.* from exam_attempts x
        where x.student_id = r.student_id and x.exam_id = r.exam_id
        order by (x.status = 'IN_PROGRESS') desc, x.attempt_number desc limit 1
      ) a on true
      left join results res on res.attempt_id = a.id
      left join exam_evaluations ev
        on ev.attempt_id = a.id and ev.is_active and ev.status = 'COMPLETED'
      left join exam_rankings rk on rk.evaluation_id = ev.id
      where r.student_id = ${studentId} and r.exam_level_id = ${levelId}
      order by r.attempt_number, r.created_at, r.id
    `.execute(this.db);
    return result.rows;
  }

  // --- question exposure -----------------------------------------------------------------------

  /** The questions the student was delivered at the level, each with its latest exposure. */
  async seenQuestions(studentId: string, levelId: string): Promise<SeenQuestions> {
    const rows = await this.db
      .selectFrom('student_question_exposures')
      .select(['question_id', (eb) => eb.fn.max<Date>('exposed_at').as('last_seen_at')])
      .where('student_id', '=', studentId)
      .where('exam_level_id', '=', levelId)
      .groupBy('question_id')
      .execute();
    return new Map(rows.map((row) => [row.question_id, row.last_seen_at]));
  }

  /** The student's attempt number at the level for the next exposure (attempts exposed so far + 1). */
  async nextExposureNumber(studentId: string, levelId: string): Promise<number> {
    // count() is a bigint: pg returns it as text.
    const result = await sql<{ next: string }>`
      select count(distinct attempt_id) + 1 as next
      from student_question_exposures
      where student_id = ${studentId} and exam_level_id = ${levelId}
    `.execute(this.db);
    return Number(result.rows[0]?.next ?? 1);
  }

  async insertExposures(
    rows: readonly {
      organizationId: string;
      studentId: string;
      examId: string;
      attemptId: string;
      questionId: string;
      sectionName: string | null;
      levelId: string;
      exposureNumber: number;
      exposedAt: Date;
    }[],
  ): Promise<void> {
    if (rows.length === 0) return;
    await this.db
      .insertInto('student_question_exposures')
      .values(
        rows.map((row) => ({
          organization_id: row.organizationId,
          student_id: row.studentId,
          exam_id: row.examId,
          attempt_id: row.attemptId,
          question_id: row.questionId,
          section_id: null,
          section_name: row.sectionName?.slice(0, 100) ?? null,
          exam_level_id: row.levelId,
          exposure_number: row.exposureNumber,
          exposed_at: row.exposedAt,
        })),
      )
      .onConflict((conflict) =>
        conflict.columns(['student_id', 'attempt_id', 'question_id']).doNothing(),
      )
      .execute();
  }
}
