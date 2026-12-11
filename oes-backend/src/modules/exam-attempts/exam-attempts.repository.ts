import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { AttemptFacts } from './exam-attempts.rules.js';

/** Data access for exam start eligibility. Reads are scoped by the student and the exam. */
export class ExamAttemptsRepository {
  constructor(private readonly db: DbExecutor) {}

  /** The student's profile with the facts the checks need (null: not a student). */
  findStudent(userId: string) {
    return this.db
      .selectFrom('student_profiles as sp')
      .select([
        'sp.user_id',
        'sp.organization_id',
        'sp.school_id',
        'sp.category_id',
        'sp.category_status',
      ])
      .where('sp.user_id', '=', userId)
      .executeTakeFirst();
  }

  /**
   * An exam of the organization with its level. A DRAFT is not visible to students, so it is
   * treated as missing (they never learn that a draft exists).
   */
  findVisibleExam(organizationId: string, examId: string) {
    return this.db
      .selectFrom('exams as e')
      .innerJoin('exam_levels as l', 'l.id', 'e.exam_level_id')
      .select([
        'e.id',
        'e.organization_id',
        'e.title',
        'e.status',
        'e.category_id',
        'e.starts_at',
        'e.ends_at',
        'e.duration_minutes',
        'e.max_attempts',
        'e.fee_amount',
        'e.proctoring_enabled',
        'e.total_marks',
        'e.pass_marks',
        'e.template_version_id',
        'l.code as level_code',
        'l.name as level_name',
        'l.sequence as level_sequence',
      ])
      .where('e.organization_id', '=', organizationId)
      .where('e.id', '=', examId)
      .where('e.status', '!=', 'DRAFT')
      .executeTakeFirst();
  }

  /** Whether the student has a verified successful registration fee payment. */
  async hasVerifiedRegistrationFee(studentId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('payments')
      .select('id')
      .where('student_id', '=', studentId)
      .where('purpose', '=', 'REGISTRATION_FEE')
      .where('status', 'in', ['SUCCEEDED', 'PARTIALLY_REFUNDED'])
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }

  async findRegistration(studentId: string, examId: string) {
    const row = await this.db
      .selectFrom('exam_registrations')
      .select(['id', 'status', 'slot_id'])
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .executeTakeFirst();
    return row ? { id: row.id, status: row.status, slotId: row.slot_id } : undefined;
  }

  /** Whether the exam has slots that are still open (then a student needs their own slot). */
  async hasOpenSlots(examId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('exam_slots')
      .select('id')
      .where('exam_id', '=', examId)
      .where('status', '!=', 'CANCELLED')
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }

  findSlot(slotId: string) {
    return this.db
      .selectFrom('exam_slots')
      .select(['id', 'starts_at', 'ends_at', 'status'])
      .where('id', '=', slotId)
      .executeTakeFirst();
  }

  /**
   * The student's results of exams of the given level sequence, newest first, for the level
   * progression check. Only the outcome and the finalization status are read.
   */
  async resultsOfLevel(
    organizationId: string,
    studentId: string,
    levelSequence: number,
  ): Promise<{ outcome: string; status: string }[]> {
    const rows = await sql<{ outcome: string; status: string }>`
      select r.outcome, r.status
      from results r
      join exams e on e.id = r.exam_id
      join exam_levels l on l.id = e.exam_level_id
      where r.student_id = ${studentId}
        and e.organization_id = ${organizationId}
        and l.sequence = ${levelSequence}
      order by r.computed_at desc, r.id
    `.execute(this.db);
    return rows.rows;
  }

  /** The student's attempts of the exam; locked when read inside the start transaction. */
  async attemptsOf(studentId: string, examId: string, lock = false): Promise<AttemptFacts[]> {
    let query = this.db
      .selectFrom('exam_attempts')
      .select(['id', 'status', 'attempt_number', 'started_at', 'expires_at', 'submitted_at'])
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .orderBy('attempt_number');
    if (lock) query = query.forUpdate();
    const rows = await query.execute();
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      attemptNumber: row.attempt_number,
      startedAt: row.started_at,
      expiresAt: row.expires_at,
      submittedAt: row.submitted_at,
    }));
  }

  /** A verified exam fee payment of the registration made after `since` (the re-attempt fee). */
  async hasExamFeePaidAfter(registrationId: string, since: Date): Promise<boolean> {
    const row = await this.db
      .selectFrom('payments')
      .select('id')
      .where('exam_registration_id', '=', registrationId)
      .where('purpose', '=', 'EXAM_FEE')
      .where('status', 'in', ['SUCCEEDED', 'PARTIALLY_REFUNDED'])
      .where('paid_at', '>', since)
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }

  async hasConsent(studentId: string, examId: string, version: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('exam_consents')
      .select('id')
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .where('consent_version', '=', version)
      .executeTakeFirst();
    return row !== undefined;
  }

  /**
   * Records the consent once per student, exam and version; repeating it changes nothing.
   * `created` is true only for the call that wrote the row. The time is the database's.
   */
  async recordConsent(values: {
    organizationId: string;
    studentId: string;
    examId: string;
    version: string;
    ip: string | null;
  }): Promise<{ acceptedAt: Date; created: boolean }> {
    const inserted = await this.db
      .insertInto('exam_consents')
      .values({
        organization_id: values.organizationId,
        student_id: values.studentId,
        exam_id: values.examId,
        consent_version: values.version,
        ip: values.ip,
      })
      .onConflict((conflict) =>
        conflict.columns(['student_id', 'exam_id', 'consent_version']).doNothing(),
      )
      .returning('accepted_at')
      .executeTakeFirst();
    if (inserted) return { acceptedAt: inserted.accepted_at, created: true };
    const existing = await this.db
      .selectFrom('exam_consents')
      .select('accepted_at')
      .where('student_id', '=', values.studentId)
      .where('exam_id', '=', values.examId)
      .where('consent_version', '=', values.version)
      .executeTakeFirstOrThrow();
    return { acceptedAt: existing.accepted_at, created: false };
  }

  /** Serializes the start of one student's attempts of one exam (released at commit). */
  async lockStart(studentId: string, examId: string): Promise<void> {
    await sql`
      select pg_advisory_xact_lock(hashtextextended(${`exam-start:${studentId}:${examId}`}, 0))
    `.execute(this.db);
  }

  /** The server closes in-progress attempts whose deadline has passed. */
  async closeExpired(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await sql`
      update exam_attempts
      set status = 'AUTO_SUBMITTED', submitted_at = expires_at
      where id in (${sql.join(ids.map((id) => sql`${id}::uuid`))}) and status = 'IN_PROGRESS'
    `.execute(this.db);
  }

  async insertAttempt(values: {
    organizationId: string;
    schoolId: string | null;
    examId: string;
    studentId: string;
    registrationId: string;
    attemptNumber: number;
    startedAt: Date;
    expiresAt: Date;
    ip: string | null;
    userAgent: string | null;
  }): Promise<{ id: string; startedAt: Date; expiresAt: Date }> {
    const row = await this.db
      .insertInto('exam_attempts')
      .values({
        organization_id: values.organizationId,
        school_id: values.schoolId,
        exam_id: values.examId,
        student_id: values.studentId,
        registration_id: values.registrationId,
        attempt_number: values.attemptNumber,
        status: 'IN_PROGRESS',
        started_at: values.startedAt,
        expires_at: values.expiresAt,
        question_order: null,
        ip: values.ip,
        user_agent: values.userAgent?.slice(0, 512) ?? null,
        submitted_at: null,
        disqualified_reason: null,
      })
      .returning(['id', 'started_at', 'expires_at'])
      .executeTakeFirstOrThrow();
    return { id: row.id, startedAt: row.started_at, expiresAt: row.expires_at };
  }

  /**
   * The template version an exam follows, with its sections in order: the source of the exam
   * instructions. Only what the student may see is selected (never questions or answers).
   */
  async templateOf(versionId: string) {
    const version = await this.db
      .selectFrom('exam_template_versions')
      .select([
        'navigation_mode',
        'negative_marking_enabled',
        'negative_marks',
        'overall_pass_percentage',
      ])
      .where('id', '=', versionId)
      .executeTakeFirst();
    if (!version) return undefined;
    const sections = await this.db
      .selectFrom('exam_template_sections')
      .select(['position', 'name', 'question_count', 'marks_per_question', 'duration_minutes'])
      .where('version_id', '=', versionId)
      .orderBy('position')
      .execute();
    return { version, sections };
  }

  findSystemCheck(studentId: string, examId: string, checkSessionId: string) {
    return this.db
      .selectFrom('exam_system_checks')
      .select(['overall_status', 'created_at'])
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .where('check_session_id', '=', checkSessionId)
      .executeTakeFirst();
  }

  /** Runs of the checks a student recorded for an exam since `since` (the hourly limit). */
  async countSystemChecksSince(studentId: string, examId: string, since: Date): Promise<number> {
    const row = await this.db
      .selectFrom('exam_system_checks')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .where('created_at', '>=', since)
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  async insertSystemCheck(values: {
    organizationId: string;
    studentId: string;
    examId: string;
    checkSessionId: string;
    overallStatus: 'PASSED' | 'WARNING' | 'FAILED';
    results: unknown;
    ip: string | null;
    userAgent: string | null;
  }): Promise<Date> {
    const row = await this.db
      .insertInto('exam_system_checks')
      .values({
        organization_id: values.organizationId,
        student_id: values.studentId,
        exam_id: values.examId,
        check_session_id: values.checkSessionId,
        overall_status: values.overallStatus,
        results: JSON.stringify(values.results),
        ip: values.ip,
        user_agent: values.userAgent?.slice(0, 512) ?? null,
      })
      .returning('created_at')
      .executeTakeFirstOrThrow();
    return row.created_at;
  }

  /** Serializes one student's recording of checks for one exam (released at commit). */
  async lockSystemCheck(studentId: string, examId: string): Promise<void> {
    await sql`
      select pg_advisory_xact_lock(hashtextextended(${`exam-check:${studentId}:${examId}`}, 0))
    `.execute(this.db);
  }
}
