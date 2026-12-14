import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

/**
 * Read-only queries for R18. Every one is keyed by the authenticated student's id (or by the
 * organization / category / school that student belongs to), uses an existing or newly added
 * index, and returns only what the dashboard shows. Nothing here writes.
 */
export class StudentDashboardRepository {
  constructor(private readonly db: DbExecutor) {}

  /** The student, their login status, school and category. Null when the account has no profile. */
  async findStudent(userId: string) {
    return this.db
      .selectFrom('student_profiles as sp')
      .innerJoin('users as u', 'u.id', 'sp.user_id')
      .select([
        'sp.user_id',
        'sp.organization_id',
        'sp.school_id',
        'sp.category_id',
        'u.status as account_status',
      ])
      .where('sp.user_id', '=', userId)
      .executeTakeFirst();
  }

  async listActiveLevels(organizationId: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'name', 'sequence'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('sequence')
      .execute();
  }

  /** The level of the student's most recent (non-cancelled) exam registration. */
  async latestRegistrationLevelId(studentId: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('exam_registrations as er')
      .innerJoin('exams as e', 'e.id', 'er.exam_id')
      .select('e.exam_level_id')
      .where('er.student_id', '=', studentId)
      .where('er.status', '<>', 'CANCELLED')
      .orderBy('er.created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row?.exam_level_id ?? null;
  }

  /** Latest PUBLISHED result at a level: the qualification for that level. */
  async latestPublishedResultAtLevel(studentId: string, levelId: string) {
    return this.db
      .selectFrom('results as r')
      .innerJoin('exams as e', 'e.id', 'r.exam_id')
      .select(['r.outcome', 'r.published_at'])
      .where('r.student_id', '=', studentId)
      .where('r.status', '=', 'PUBLISHED')
      .where('e.exam_level_id', '=', levelId)
      .orderBy('r.published_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  /** The student's latest PUBLISHED exam result with its rank (the ranking data OES already stores). */
  async latestExamResult(studentId: string) {
    return this.db
      .selectFrom('results as r')
      .innerJoin('exams as e', 'e.id', 'r.exam_id')
      .select([
        'r.id',
        'r.exam_id',
        'e.title',
        'r.percentage',
        'r.outcome',
        'r.rank',
        'r.published_at',
      ])
      .where('r.student_id', '=', studentId)
      .where('r.status', '=', 'PUBLISHED')
      .orderBy('r.published_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  /** Published results of one exam: the leaderboard's participant count. */
  async countPublishedResults(examId: string): Promise<number> {
    const row = await this.db
      .selectFrom('results')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('exam_id', '=', examId)
      .where('status', '=', 'PUBLISHED')
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  /** The category's practice daily-limit override, when one is configured. */
  async practiceLimitOverride(organizationId: string, categoryId: string) {
    return this.db
      .selectFrom('practice_test_config')
      .select([
        'daily_limit',
        'limit_enabled',
        'total_questions',
        'time_per_question_seconds',
        'duration_seconds',
        'proctoring_enabled',
        'is_active',
      ])
      .where('organization_id', '=', organizationId)
      .where('category_id', '=', categoryId)
      .executeTakeFirst();
  }

  async latestPracticeResult(studentId: string) {
    return this.db
      .selectFrom('practice_attempts')
      .select(['id', 'title', 'score_percentage', 'completed_at'])
      .where('student_id', '=', studentId)
      .where('status', '=', 'COMPLETED')
      .orderBy('completed_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  /**
   * Practice tests STARTED (created) today, abandoned ones excluded: the same count the practice
   * limit is enforced with. "Today" is the calendar day in `timeZone` containing `now`, bounded in
   * SQL so daylight-saving days are handled by PostgreSQL.
   */
  async countPracticeStartedToday(studentId: string, now: Date, timeZone: string) {
    const dayStart = sql<Date>`(date_trunc('day', ${now}::timestamptz at time zone ${timeZone}) at time zone ${timeZone})`;
    const row = await this.db
      .selectFrom('practice_attempts')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('student_id', '=', studentId)
      .where('status', '!=', 'ABANDONED')
      .where('started_at', '>=', dayStart)
      .where('started_at', '<', sql<Date>`(${dayStart} + interval '1 day')`)
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  /** The paid registration fee when there is one, else the latest attempt. */
  async latestRegistrationFeePayment(studentId: string) {
    return (
      this.db
        .selectFrom('payments')
        .select(['status', 'amount', 'currency'])
        .where('student_id', '=', studentId)
        .where('purpose', '=', 'REGISTRATION_FEE')
        // A paid fee wins over later (superseded or failed) attempts.
        .orderBy(sql`(status in ('SUCCEEDED', 'PARTIALLY_REFUNDED'))`, 'desc')
        .orderBy('created_at', 'desc')
        .limit(1)
        .executeTakeFirst()
    );
  }

  /**
   * The next PUBLISHED exam of the student's category that has not ended yet. Exams without a
   * schedule are skipped: a countdown needs a start time.
   */
  async nextExam(organizationId: string, categoryId: string, now: Date) {
    return this.db
      .selectFrom('exams as e')
      .innerJoin('exam_levels as l', 'l.id', 'e.exam_level_id')
      .select([
        'e.id',
        'e.title',
        'e.status',
        'e.starts_at',
        'e.ends_at',
        'e.duration_minutes',
        'e.max_attempts',
        'l.name as level_name',
      ])
      .where('e.organization_id', '=', organizationId)
      .where('e.category_id', '=', categoryId)
      .where('e.status', '=', 'PUBLISHED')
      .where('e.starts_at', 'is not', null)
      .where(
        sql<boolean>`coalesce(e.ends_at, e.starts_at + make_interval(mins => e.duration_minutes)) > ${now}`,
      )
      .orderBy('e.starts_at')
      .limit(1)
      .executeTakeFirst();
  }

  async registrationFor(studentId: string, examId: string) {
    return this.db
      .selectFrom('exam_registrations')
      .select('status')
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .executeTakeFirst();
  }

  async attemptCounts(studentId: string, examId: string) {
    const rows = await this.db
      .selectFrom('exam_attempts')
      .select(['status', (eb) => eb.fn.countAll<string>().as('total')])
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .groupBy('status')
      .execute();
    const inProgress = rows.find((row) => row.status === 'IN_PROGRESS');
    const finished = rows
      .filter((row) => row.status !== 'IN_PROGRESS')
      .reduce((sum, row) => sum + Number(row.total), 0);
    return { finished, hasInProgress: inProgress !== undefined && Number(inProgress.total) > 0 };
  }

  /**
   * Published materials this student may see: organization-wide, or narrowed to their school,
   * category, level or the upcoming exam. Exam- and level-specific items rank first. Materials
   * the library restricts to some students (visibility other than ALL_STUDENTS) are left out.
   */
  async listStudyMaterials(
    student: { organizationId: string; schoolId: string | null; categoryId: string | null },
    levelId: string | null,
    examId: string | null,
    limit: number,
  ) {
    let builder = this.db
      .selectFrom('study_materials as m')
      .leftJoin('exam_levels as l', 'l.id', 'm.exam_level_id')
      .leftJoin('student_categories as c', 'c.id', 'm.category_id')
      .select([
        'm.id',
        'm.title',
        'm.description',
        'm.material_type',
        'm.external_url',
        'c.name as category_name',
        'l.name as level_name',
      ])
      .where('m.organization_id', '=', student.organizationId)
      .where('m.is_published', '=', true)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('study_material_visibility as sv')
              .select('sv.material_id')
              .whereRef('sv.material_id', '=', 'm.id')
              .where('sv.visibility_type', '<>', 'ALL_STUDENTS'),
          ),
        ),
      )
      .where((eb) =>
        student.schoolId
          ? eb.or([eb('m.school_id', 'is', null), eb('m.school_id', '=', student.schoolId)])
          : eb('m.school_id', 'is', null),
      )
      .where((eb) =>
        student.categoryId
          ? eb.or([eb('m.category_id', 'is', null), eb('m.category_id', '=', student.categoryId)])
          : eb('m.category_id', 'is', null),
      )
      .where((eb) =>
        levelId
          ? eb.or([eb('m.exam_level_id', 'is', null), eb('m.exam_level_id', '=', levelId)])
          : eb('m.exam_level_id', 'is', null),
      )
      .where((eb) =>
        examId
          ? eb.or([eb('m.exam_id', 'is', null), eb('m.exam_id', '=', examId)])
          : eb('m.exam_id', 'is', null),
      );
    builder = builder
      .orderBy(sql`(m.exam_id is not null)`, 'desc')
      .orderBy(sql`(m.exam_level_id is not null)`, 'desc')
      .orderBy('m.published_at', 'desc')
      .orderBy('m.id');
    return builder.limit(limit).execute();
  }

  /** The user's own notifications: unread first, then newest. */
  async listNotifications(userId: string, limit: number) {
    return this.db
      .selectFrom('notifications')
      .select(['id', 'title', 'message', 'created_at', 'read_at'])
      .where('user_id', '=', userId)
      .orderBy(sql`(read_at is null)`, 'desc')
      .orderBy('created_at', 'desc')
      .limit(limit)
      .execute();
  }

  /** Published, unexpired announcements for students (or everyone) of the student's school. */
  async listAnnouncements(
    student: { organizationId: string; schoolId: string | null },
    now: Date,
    limit: number,
  ) {
    return this.db
      .selectFrom('announcements')
      .select(['id', 'title', 'message', 'published_at'])
      .where('organization_id', '=', student.organizationId)
      .where('audience_role', 'in', ['STUDENT', 'ALL'])
      .where('published_at', 'is not', null)
      .where('published_at', '<=', now)
      .where((eb) => eb.or([eb('expires_at', 'is', null), eb('expires_at', '>', now)]))
      .where((eb) =>
        student.schoolId
          ? eb.or([eb('school_id', 'is', null), eb('school_id', '=', student.schoolId)])
          : eb('school_id', 'is', null),
      )
      .orderBy('published_at', 'desc')
      .limit(limit)
      .execute();
  }
}
