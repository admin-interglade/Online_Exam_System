import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { EligibilityStatus } from './level-eligibility.tables.js';

/**
 * Data access for next-level eligibility. The level of an exam is matched by its normalized code
 * (upper case, spaces and dashes as `_`), the same key `levelKey` produces, so a template's
 * `nextLevel` override (`LEVEL_2`) finds `Level 2`.
 */

const LEVEL_KEY = sql`upper(regexp_replace(btrim(l.code), '[[:space:]-]+', '_', 'g'))`;

/** A published, QUALIFIED evaluation: the stored qualification that opens the next level. */
export interface QualifiedSource {
  attempt_id: string;
  student_id: string;
  organization_id: string;
  source_exam_id: string;
  source_level_id: string;
  source_sequence: number;
  category_id: string;
  next_level_code: string;
  evaluated_at: Date;
  published_at: Date;
}

export interface TargetExam {
  id: string;
  title: string;
  starts_at: Date | null;
  ends_at: Date | null;
  duration_minutes: number;
  fee_amount: string;
  fee_required_for_first_attempt: boolean;
  exam_level_id: string;
  level_name: string;
  level_sequence: number;
}

export interface StudentRecipient {
  user_id: string;
  organization_id: string;
  school_id: string | null;
  category_id: string | null;
  category_status: 'ASSIGNED' | 'PENDING_REVIEW';
  full_name: string;
  email: string;
}

export interface EligibilityListRow {
  id: string;
  student_id: string;
  full_name: string;
  email: string;
  school_name: string | null;
  status: EligibilityStatus;
  derived_status: EligibilityStatus;
  origin: 'QUALIFICATION' | 'ADMIN';
  source_exam_id: string | null;
  source_exam_title: string | null;
  source_attempt_id: string | null;
  qualified_at: Date | null;
  expires_at: Date | null;
  reason: string | null;
  used_attempts: number;
}

export interface SourceFilter {
  readonly attemptId?: string;
  readonly examId?: string;
  readonly studentId?: string;
  /** Only sources whose next level is this normalized level key. */
  readonly nextLevelKey?: string;
  /** Only sources with no eligibility yet for a currently active target exam. */
  readonly unprocessed?: boolean;
  readonly now: Date;
  readonly limit?: number;
}

export class LevelEligibilityRepository {
  constructor(private readonly db: DbExecutor) {}

  /** Published results whose active evaluation is QUALIFIED and names a next level. */
  async qualifiedSources(filter: SourceFilter): Promise<QualifiedSource[]> {
    const conditions = [
      sql`ev.is_active and ev.status = 'COMPLETED' and ev.qualification_status = 'QUALIFIED'`,
      sql`ev.next_level_code is not null`,
    ];
    if (filter.attemptId) conditions.push(sql`ev.attempt_id = ${filter.attemptId}`);
    if (filter.examId) conditions.push(sql`ev.exam_id = ${filter.examId}`);
    if (filter.studentId) conditions.push(sql`ev.student_id = ${filter.studentId}`);
    if (filter.nextLevelKey) {
      conditions.push(
        sql`upper(regexp_replace(btrim(ev.next_level_code), '[[:space:]-]+', '_', 'g')) = ${filter.nextLevelKey}`,
      );
    }
    if (filter.unprocessed) {
      conditions.push(sql`exists (
        select 1 from exams t
        join exam_levels tl on tl.id = t.exam_level_id
        where t.organization_id = ev.organization_id and t.category_id = e.category_id
          and t.status = 'PUBLISHED' and t.cancelled_at is null
          and (t.ends_at is null or t.ends_at > ${filter.now})
          and upper(regexp_replace(btrim(tl.code), '[[:space:]-]+', '_', 'g'))
              = upper(regexp_replace(btrim(ev.next_level_code), '[[:space:]-]+', '_', 'g'))
          and not exists (
            select 1 from exam_level_eligibilities x
            where x.student_id = ev.student_id and x.target_exam_id = t.id)
      )`);
    }
    const result = await sql<QualifiedSource>`
      select ev.attempt_id, ev.student_id, ev.organization_id, ev.exam_id as source_exam_id,
             e.exam_level_id as source_level_id, l.sequence as source_sequence, e.category_id,
             ev.next_level_code, ev.evaluated_at, r.published_at
      from exam_evaluations ev
      join results r on r.attempt_id = ev.attempt_id and r.status = 'PUBLISHED'
      join exams e on e.id = ev.exam_id
      join exam_levels l on l.id = e.exam_level_id
      where ${sql.join(conditions, sql` and `)}
      order by r.published_at, ev.attempt_id
      ${filter.limit ? sql`limit ${filter.limit}` : sql``}
    `.execute(this.db);
    return result.rows;
  }

  /** The exams a qualified student is invited to: same category, next level, still scheduled. */
  async activeTargets(
    organizationId: string,
    categoryId: string,
    nextLevelCode: string,
    now: Date,
  ): Promise<TargetExam[]> {
    const key = nextLevelCode.trim().toUpperCase().replace(/[\s-]+/g, '_');
    const result = await sql<TargetExam>`
      select e.id, e.title, e.starts_at, e.ends_at, e.duration_minutes, e.fee_amount,
             e.fee_required_for_first_attempt, e.exam_level_id, l.name as level_name,
             l.sequence as level_sequence
      from exams e
      join exam_levels l on l.id = e.exam_level_id
      where e.organization_id = ${organizationId} and e.category_id = ${categoryId}
        and e.status = 'PUBLISHED' and e.cancelled_at is null
        and (e.ends_at is null or e.ends_at > ${now})
        and ${LEVEL_KEY} = ${key}
      order by e.starts_at nulls last, e.id
    `.execute(this.db);
    return result.rows;
  }

  /** The exam as an eligibility target (for admin grants and syncs), any status but DRAFT. */
  async targetExam(organizationId: string, examId: string) {
    const result = await sql<
      TargetExam & {
        status: string;
        category_id: string;
        organization_id: string;
        level_code: string;
        cancelled_at: Date | null;
      }
    >`
      select e.id, e.title, e.starts_at, e.ends_at, e.duration_minutes, e.fee_amount,
             e.fee_required_for_first_attempt, e.exam_level_id, l.name as level_name,
             l.sequence as level_sequence, l.code as level_code, e.status, e.category_id,
             e.organization_id, e.cancelled_at
      from exams e join exam_levels l on l.id = e.exam_level_id
      where e.id = ${examId} and e.organization_id = ${organizationId}
    `.execute(this.db);
    return result.rows[0];
  }

  /** Inserts the eligibility; null when the student already has one for the target exam. */
  async insertEligibility(values: {
    organizationId: string;
    studentId: string;
    sourceExamId: string | null;
    sourceAttemptId: string | null;
    sourceLevelId: string | null;
    targetExamId: string;
    targetLevelId: string;
    origin: 'QUALIFICATION' | 'ADMIN';
    qualifiedAt: Date | null;
    publishedAt: Date | null;
    expiresAt: Date | null;
    reason: string | null;
    createdBy: string | null;
  }): Promise<string | null> {
    const row = await this.db
      .insertInto('exam_level_eligibilities')
      .values({
        organization_id: values.organizationId,
        student_id: values.studentId,
        source_exam_id: values.sourceExamId,
        source_attempt_id: values.sourceAttemptId,
        source_level_id: values.sourceLevelId,
        target_exam_id: values.targetExamId,
        target_level_id: values.targetLevelId,
        status: 'ELIGIBLE',
        origin: values.origin,
        qualified_at: values.qualifiedAt,
        published_at: values.publishedAt,
        expires_at: values.expiresAt,
        reason: values.reason,
        created_by: values.createdBy,
        updated_by: values.createdBy,
      })
      .onConflict((conflict) => conflict.columns(['student_id', 'target_exam_id']).doNothing())
      .returning('id')
      .executeTakeFirst();
    return row?.id ?? null;
  }

  async findForStudentAndExam(studentId: string, targetExamId: string) {
    return this.db
      .selectFrom('exam_level_eligibilities')
      .selectAll()
      .where('student_id', '=', studentId)
      .where('target_exam_id', '=', targetExamId)
      .executeTakeFirst();
  }

  async findById(organizationId: string, examId: string, id: string) {
    return this.db
      .selectFrom('exam_level_eligibilities')
      .selectAll()
      .where('id', '=', id)
      .where('organization_id', '=', organizationId)
      .where('target_exam_id', '=', examId)
      .forUpdate()
      .executeTakeFirst();
  }

  /** Every stored eligibility of the student for exams of one level (all statuses). */
  async rowsForLevel(studentId: string, levelId: string) {
    return this.db
      .selectFrom('exam_level_eligibilities as el')
      .innerJoin('exams as e', 'e.id', 'el.target_exam_id')
      .select([
        'el.id',
        'el.target_exam_id',
        'el.status',
        'el.expires_at',
        'e.status as exam_status',
        'e.starts_at',
        'e.ends_at',
        'e.cancelled_at',
      ])
      .where('el.student_id', '=', studentId)
      .where('el.target_level_id', '=', levelId)
      .orderBy('e.starts_at')
      .execute();
  }

  async levelBySequence(organizationId: string, sequence: number) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'code', 'name', 'sequence'])
      .where('organization_id', '=', organizationId)
      .where('sequence', '=', sequence)
      .where('is_active', '=', true)
      .executeTakeFirst();
  }

  /** The student's results of exams of one level, for the "why not eligible" reason. */
  async resultsOfLevel(
    organizationId: string,
    studentId: string,
    sequence: number,
  ): Promise<{ status: string }[]> {
    const result = await sql<{ status: string }>`
      select r.status
      from results r
      join exams e on e.id = r.exam_id
      join exam_levels l on l.id = e.exam_level_id
      where r.student_id = ${studentId} and e.organization_id = ${organizationId}
        and l.sequence = ${sequence}
    `.execute(this.db);
    return result.rows;
  }

  async student(userId: string): Promise<StudentRecipient | undefined> {
    return this.db
      .selectFrom('student_profiles as sp')
      .innerJoin('users as u', 'u.id', 'sp.user_id')
      .select([
        'sp.user_id',
        'sp.organization_id',
        'sp.school_id',
        'sp.category_id',
        'sp.category_status',
        'sp.full_name',
        'u.email',
      ])
      .where('sp.user_id', '=', userId)
      .executeTakeFirst();
  }

  /** The student's registration for the exam, created at eligibility (never touched if present). */
  async ensureRegistration(values: {
    organizationId: string;
    schoolId: string | null;
    examId: string;
    studentId: string;
    confirmed: boolean;
    now: Date;
  }): Promise<void> {
    await this.db
      .insertInto('exam_registrations')
      .values({
        organization_id: values.organizationId,
        school_id: values.schoolId,
        exam_id: values.examId,
        student_id: values.studentId,
        status: values.confirmed ? 'CONFIRMED' : 'PENDING_PAYMENT',
        confirmed_at: values.confirmed ? values.now : null,
      })
      .onConflict((conflict) => conflict.columns(['exam_id', 'student_id']).doNothing())
      .execute();
  }

  async markNotified(id: string, now: Date): Promise<void> {
    await this.db
      .updateTable('exam_level_eligibilities')
      .set({ notified_at: now })
      .where('id', '=', id)
      .execute();
  }

  /** Turns the eligibility USED once the student's finished attempts reach the exam's limit. */
  async markUsedIfExhausted(studentId: string, examId: string): Promise<boolean> {
    const result = await sql`
      update exam_level_eligibilities el
      set status = 'USED'
      where el.student_id = ${studentId} and el.target_exam_id = ${examId}
        and el.status = 'ELIGIBLE'
        and (select count(*) from exam_attempts a
             where a.student_id = el.student_id and a.exam_id = el.target_exam_id
               and a.status in ('SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED', 'DISQUALIFIED'))
            >= (select e.max_attempts from exams e where e.id = el.target_exam_id)
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  /**
   * Eligibilities from a qualification whose source evaluation is now NOT_QUALIFIED (a
   * re-evaluation) and that the student has not started: they are withdrawn.
   */
  async staleEligibilityIds(filter: { attemptId?: string; examId?: string }): Promise<string[]> {
    const conditions = [
      sql`el.origin = 'QUALIFICATION' and el.status = 'ELIGIBLE' and el.source_attempt_id is not null`,
      sql`exists (
        select 1 from exam_evaluations ev
        where ev.attempt_id = el.source_attempt_id and ev.is_active
          and ev.status = 'COMPLETED' and ev.qualification_status = 'NOT_QUALIFIED')`,
      sql`not exists (
        select 1 from exam_attempts a
        where a.student_id = el.student_id and a.exam_id = el.target_exam_id)`,
    ];
    if (filter.attemptId) conditions.push(sql`el.source_attempt_id = ${filter.attemptId}`);
    if (filter.examId) conditions.push(sql`el.source_exam_id = ${filter.examId}`);
    const result = await sql<{ id: string }>`
      select el.id from exam_level_eligibilities el where ${sql.join(conditions, sql` and `)}
      limit 500
    `.execute(this.db);
    return result.rows.map((row) => row.id);
  }

  async setStatus(
    id: string,
    values: { status: EligibilityStatus; reason?: string | null; updatedBy?: string | null },
  ): Promise<void> {
    await this.db
      .updateTable('exam_level_eligibilities')
      .set({
        status: values.status,
        ...(values.reason === undefined ? {} : { reason: values.reason }),
        updated_by: values.updatedBy ?? null,
      })
      .where('id', '=', id)
      .execute();
  }

  async reactivate(
    id: string,
    values: { reason: string; expiresAt: Date | null; updatedBy: string },
  ): Promise<void> {
    await this.db
      .updateTable('exam_level_eligibilities')
      .set({
        status: 'ELIGIBLE',
        origin: 'ADMIN',
        reason: values.reason,
        expires_at: values.expiresAt,
        updated_by: values.updatedBy,
      })
      .where('id', '=', id)
      .execute();
  }

  // --- admin list -----------------------------------------------------------------------------

  async list(input: {
    organizationId: string;
    examId: string;
    now: Date;
    status: EligibilityStatus | null;
    search: string | null;
    limit: number;
    offset: number;
  }): Promise<{ rows: EligibilityListRow[]; total: number }> {
    const derived = sql`(case when el.status = 'ELIGIBLE' and el.expires_at is not null
      and el.expires_at <= ${input.now} then 'EXPIRED' else el.status end)`;
    const conditions = [
      sql`el.organization_id = ${input.organizationId}`,
      sql`el.target_exam_id = ${input.examId}`,
    ];
    if (input.status) conditions.push(sql`${derived} = ${input.status}`);
    if (input.search) {
      const pattern = `%${input.search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      conditions.push(sql`(sp.full_name ilike ${pattern} or u.email ilike ${pattern})`);
    }
    const where = sql.join(conditions, sql` and `);
    const total = await sql<{ total: string }>`
      select count(*) as total
      from exam_level_eligibilities el
      join student_profiles sp on sp.user_id = el.student_id
      join users u on u.id = el.student_id
      where ${where}
    `.execute(this.db);
    const rows = await sql<EligibilityListRow>`
      select el.id, el.student_id, sp.full_name, u.email, s.name as school_name, el.status,
             ${derived} as derived_status, el.origin, el.source_exam_id,
             se.title as source_exam_title, el.source_attempt_id, el.qualified_at, el.expires_at,
             el.reason,
             (select count(*)::int from exam_attempts a
              where a.student_id = el.student_id and a.exam_id = el.target_exam_id
                and a.status in ('SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED', 'DISQUALIFIED'))
               as used_attempts
      from exam_level_eligibilities el
      join student_profiles sp on sp.user_id = el.student_id
      join users u on u.id = el.student_id
      left join schools s on s.id = sp.school_id
      left join exams se on se.id = el.source_exam_id
      where ${where}
      order by sp.full_name, el.id
      limit ${input.limit} offset ${input.offset}
    `.execute(this.db);
    return { rows: rows.rows, total: Number(total.rows[0]?.total ?? 0) };
  }

  /** A student of the organization (admin grants), with the facts the grant checks. */
  async studentOfOrganization(organizationId: string, studentId: string) {
    const student = await this.student(studentId);
    return student && student.organization_id === organizationId ? student : undefined;
  }

  /** Whether the eligibility row's student has any attempt of the target exam. */
  async hasAttempts(studentId: string, examId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('exam_attempts')
      .select('id')
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }
}
