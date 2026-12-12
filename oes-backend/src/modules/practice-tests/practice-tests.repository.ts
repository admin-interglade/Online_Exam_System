import { type Insertable, type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';
import type { PracticeAttemptsTable } from '../student-dashboard/student-dashboard.tables.js';

import type { PracticeAttemptQuestionsTable } from './practice-tests.tables.js';

type NewAttempt = Insertable<PracticeAttemptsTable>;

/**
 * Who owns an attempt: a signed-in student (by id) or a visitor (by the hash of the secret they
 * were given). Every read of an attempt names its owner, so nobody can open another's.
 */
export type PracticeOwner =
  | { readonly kind: 'student'; readonly userId: string }
  | { readonly kind: 'visitor'; readonly tokenHash: string };

/** Questions the runner can serve: approved, active, of the category, with a usable answer key. */
const eligible = sql<boolean>`(
  questions.is_active
  and questions.review_status = 'APPROVED'
  and (
    (questions.type = 'NUMERIC' and questions.answer_key is not null
      and jsonb_typeof(questions.answer_key -> 'value') = 'number')
    or (questions.type in ('SINGLE_CHOICE', 'TRUE_FALSE')
      and (select count(*) from question_options o where o.question_id = questions.id) >= 2
      and (select count(*) from question_options o
            where o.question_id = questions.id and o.is_correct) = 1)
  )
)`;

/**
 * Narrows the question pool of a practice test (improvement plan tests). Topic and subject names
 * match case-insensitively after trimming; `difficulty` is the question's own difficulty.
 */
export interface PracticePoolFilter {
  readonly topics?: readonly string[];
  readonly subject?: string | null;
  readonly difficulty?: 'EASY' | 'MEDIUM' | 'HARD' | null;
}

const normalizedName = (value: string) => value.trim().toLowerCase();

function poolConditions(filter: PracticePoolFilter | undefined) {
  const parts: RawBuilder<boolean>[] = [];
  const topics = (filter?.topics ?? []).map(normalizedName).filter((name) => name !== '');
  const subject = filter?.subject ? normalizedName(filter.subject) : '';
  if (topics.length > 0 || subject !== '') {
    const alternatives: RawBuilder<unknown>[] = [];
    if (topics.length > 0) {
      alternatives.push(sql`lower(btrim(questions.topic)) in (${sql.join(topics)})`);
    }
    if (subject !== '') alternatives.push(sql`lower(btrim(questions.subject)) = ${subject}`);
    parts.push(sql<boolean>`(${sql.join(alternatives, sql` or `)})`);
  }
  if (filter?.difficulty) parts.push(sql<boolean>`questions.difficulty = ${filter.difficulty}`);
  return parts;
}

/** Narrowing of a student's completed attempts. */
export interface HistoryFilters {
  from: string | undefined;
  to: string | undefined;
  categoryId: string | undefined;
  timeZone: string;
}

/** One row of the results history. */
export interface CompletedRow {
  id: string;
  category_id: string | null;
  category_name: string | null;
  completed_at: Date;
  total_questions: number | null;
  correct_count: number | null;
  answered_count: number | null;
  score: string | null;
  total_marks: string | null;
  score_percentage: string | null;
  time_taken_seconds: number | null;
  auto_submitted: boolean;
}

/** Data access for practice tests. Every query is scoped to one organization or student. */
export class PracticeTestsRepository {
  constructor(private readonly db: DbExecutor) {}

  findStudent(userId: string) {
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

  findCategory(organizationId: string, id: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name', 'is_active'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  findConfig(organizationId: string, categoryId: string) {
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

  /** Serializes one student's attempt creation (released at commit). */
  async lockStudent(studentId: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`practice:${studentId}`}, 0))`.execute(
      this.db,
    );
  }

  /** Serializes one visitor address's attempt creation (released at commit). */
  async lockVisitor(keyHash: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`practice:visitor:${keyHash}`}, 0))`.execute(
      this.db,
    );
  }

  /** Attempts a visitor address started (created) in the window; abandoned ones do not count. */
  async countStartedByVisitor(
    organizationId: string,
    keyHash: string,
    start: Date,
    end: Date,
  ): Promise<number> {
    const row = await this.db
      .selectFrom('practice_attempts')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('organization_id', '=', organizationId)
      .where('visitor_key_hash', '=', keyHash)
      .where('status', '!=', 'ABANDONED')
      .where('started_at', '>=', start)
      .where('started_at', '<', end)
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  /** The calendar day containing `now` in `timeZone`, bounded in SQL (daylight saving aware). */
  async dayWindow(now: Date, timeZone: string): Promise<{ start: Date; end: Date }> {
    const result = await sql<{ start: Date; end: Date }>`
      select
        (date_trunc('day', ${now}::timestamptz at time zone ${timeZone}) at time zone ${timeZone}) as start,
        ((date_trunc('day', ${now}::timestamptz at time zone ${timeZone}) + interval '1 day')
          at time zone ${timeZone}) as end
    `.execute(this.db);
    const [row] = result.rows;
    if (!row) throw new Error('day window not computed');
    return row;
  }

  /** Practice tests the student started (created) in the window; abandoned ones do not count. */
  async countStarted(studentId: string, start: Date, end: Date): Promise<number> {
    const row = await this.db
      .selectFrom('practice_attempts')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('student_id', '=', studentId)
      .where('status', '!=', 'ABANDONED')
      .where('started_at', '>=', start)
      .where('started_at', '<', end)
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  async poolSize(organizationId: string, categoryId: string): Promise<number> {
    const row = await this.db
      .selectFrom('questions')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('organization_id', '=', organizationId)
      .where('category_id', '=', categoryId)
      .where(eligible)
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  /** `count` random eligible question ids (random order), optionally narrowed by `filter`. */
  async draw(
    organizationId: string,
    categoryId: string,
    count: number,
    filter?: PracticePoolFilter,
  ): Promise<string[]> {
    let query = this.db
      .selectFrom('questions')
      .select('questions.id')
      .where('organization_id', '=', organizationId)
      .where('category_id', '=', categoryId)
      .where(eligible);
    for (const condition of poolConditions(filter)) query = query.where(condition);
    const rows = await query
      .orderBy(sql`random()`)
      .limit(count)
      .execute();
    return rows.map((row) => row.id);
  }

  /** How many eligible questions match `filter`, in total and per difficulty. */
  async poolCounts(
    organizationId: string,
    categoryId: string,
    filter?: PracticePoolFilter,
  ): Promise<{ total: number; EASY: number; MEDIUM: number; HARD: number }> {
    let query = this.db
      .selectFrom('questions')
      .select((eb) => [
        eb.fn.countAll<string>().as('total'),
        sql<string>`count(*) filter (where questions.difficulty = 'EASY')`.as('easy'),
        sql<string>`count(*) filter (where questions.difficulty = 'MEDIUM')`.as('medium'),
        sql<string>`count(*) filter (where questions.difficulty = 'HARD')`.as('hard'),
      ])
      .where('organization_id', '=', organizationId)
      .where('category_id', '=', categoryId)
      .where(eligible);
    for (const condition of poolConditions(filter)) query = query.where(condition);
    const row = await query.executeTakeFirstOrThrow();
    return {
      total: Number(row.total),
      EASY: Number(row.easy),
      MEDIUM: Number(row.medium),
      HARD: Number(row.hard),
    };
  }

  questions(ids: readonly string[]) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db
      .selectFrom('questions')
      .select(['id', 'type', 'stem', 'explanation', 'answer_key'])
      .where('id', 'in', [...ids])
      .execute();
  }

  options(questionIds: readonly string[]) {
    if (questionIds.length === 0) return Promise.resolve([]);
    return this.db
      .selectFrom('question_options')
      .select(['id', 'question_id', 'position', 'label', 'is_correct'])
      .where('question_id', 'in', [...questionIds])
      .orderBy('question_id')
      .orderBy('position')
      .execute();
  }

  /** The student's attempt that is still open (not finished), newest first. */
  findOpenAttempt(studentId: string, categoryId: string) {
    return this.db
      .selectFrom('practice_attempts')
      .selectAll()
      .where('student_id', '=', studentId)
      .where('category_id', '=', categoryId)
      .where('status', 'in', ['CREATED', 'IN_PROGRESS'])
      .orderBy('started_at', 'desc')
      .executeTakeFirst();
  }

  /** The student's unfinished attempt of any category (improvement plan tests resume by id). */
  findOpenAttemptAny(studentId: string) {
    return this.db
      .selectFrom('practice_attempts')
      .selectAll()
      .where('student_id', '=', studentId)
      .where('status', 'in', ['CREATED', 'IN_PROGRESS'])
      .orderBy('started_at', 'desc')
      .executeTakeFirst();
  }

  async insertAttempt(values: NewAttempt): Promise<void> {
    await this.db.insertInto('practice_attempts').values(values).execute();
  }

  async insertQuestions(
    values: readonly Insertable<PracticeAttemptQuestionsTable>[],
  ): Promise<void> {
    if (values.length === 0) return;
    await this.db
      .insertInto('practice_attempt_questions')
      .values([...values])
      .execute();
  }

  /** Locks the owner's own attempt for the rest of the transaction. */
  lockAttempt(id: string, owner: PracticeOwner) {
    return this.db
      .selectFrom('practice_attempts')
      .selectAll()
      .where('id', '=', id)
      .where((eb) =>
        owner.kind === 'student'
          ? eb('student_id', '=', owner.userId)
          : eb.and([eb('student_id', 'is', null), eb('visitor_token_hash', '=', owner.tokenHash)]),
      )
      .forUpdate()
      .executeTakeFirst();
  }

  findAttempt(id: string, owner: PracticeOwner) {
    return this.db
      .selectFrom('practice_attempts')
      .selectAll()
      .where('id', '=', id)
      .where((eb) =>
        owner.kind === 'student'
          ? eb('student_id', '=', owner.userId)
          : eb.and([eb('student_id', 'is', null), eb('visitor_token_hash', '=', owner.tokenHash)]),
      )
      .executeTakeFirst();
  }

  attemptQuestions(attemptId: string) {
    return this.db
      .selectFrom('practice_attempt_questions as pq')
      .innerJoin('questions as q', 'q.id', 'pq.question_id')
      .select([
        'pq.question_order',
        'pq.question_id',
        'pq.action',
        'pq.selected_option_id',
        'pq.answer_text',
        'pq.is_correct',
        'pq.marks_awarded',
        'pq.max_marks',
        'q.default_marks',
        'q.type',
        'q.stem',
        'q.explanation',
        'q.answer_key',
      ])
      .where('pq.attempt_id', '=', attemptId)
      .orderBy('pq.question_order')
      .execute();
  }

  async updateAttempt(
    id: string,
    values: {
      status?: 'CREATED' | 'IN_PROGRESS' | 'COMPLETED' | 'EXPIRED';
      began_at?: Date;
      expires_at?: Date;
      question_started_at?: Date | null;
      current_question_index?: number;
      completed_at?: Date;
      score_percentage?: number;
      score?: number;
      total_marks?: number;
      correct_count?: number;
      answered_count?: number;
      time_taken_seconds?: number;
      auto_submitted?: boolean;
    },
  ): Promise<void> {
    await this.db.updateTable('practice_attempts').set(values).where('id', '=', id).execute();
  }

  /**
   * Writes each question's marks and what its answer earned (a correct answer earns the
   * question's marks, anything else 0; practice has no negative marking), and returns the totals.
   * Runs inside the finalizing transaction.
   */
  async settleMarks(attemptId: string): Promise<{ score: number; totalMarks: number }> {
    await sql`
      update practice_attempt_questions pq
      set max_marks = q.default_marks,
          marks_awarded = case when pq.is_correct then q.default_marks else 0 end
      from questions q
      where q.id = pq.question_id and pq.attempt_id = ${attemptId}
    `.execute(this.db);
    const totals = await sql<{ score: string | null; total: string | null }>`
      select sum(marks_awarded) as score, sum(max_marks) as total
      from practice_attempt_questions where attempt_id = ${attemptId}
    `.execute(this.db);
    const [row] = totals.rows;
    return { score: Number(row?.score ?? 0), totalMarks: Number(row?.total ?? 0) };
  }

  /**
   * Published study materials related to a practice test: of the organization, not narrowed to
   * another school, for the attempt's category (or no category), with no exam or level
   * restriction. Only materials with an https link are useful to the student. Materials the
   * library restricts to some students (visibility other than ALL_STUDENTS) are left out.
   */
  relatedMaterials(
    organizationId: string,
    schoolId: string | null,
    categoryId: string | null,
    limit: number,
  ) {
    return this.db
      .selectFrom('study_materials as m')
      .select(['m.id', 'm.title', 'm.description', 'm.material_type', 'm.external_url'])
      .where('m.organization_id', '=', organizationId)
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
      .where('m.external_url', 'is not', null)
      .where('m.exam_id', 'is', null)
      .where('m.exam_level_id', 'is', null)
      .where((eb) =>
        schoolId
          ? eb.or([eb('m.school_id', 'is', null), eb('m.school_id', '=', schoolId)])
          : eb('m.school_id', 'is', null),
      )
      .where((eb) =>
        categoryId
          ? eb.or([eb('m.category_id', 'is', null), eb('m.category_id', '=', categoryId)])
          : eb('m.category_id', 'is', null),
      )
      .orderBy(sql`(m.category_id is not null)`, 'desc')
      .orderBy('m.published_at', 'desc')
      .orderBy('m.id')
      .limit(limit)
      .execute();
  }

  /** A student's completed attempts, optionally narrowed and sorted, one page at a time. */
  async listCompleted(
    studentId: string,
    filters: HistoryFilters,
    sort: { by: 'submittedAt' | 'score' | 'percentage'; order: 'asc' | 'desc' },
    page: { limit: number; offset: number },
  ) {
    const where = this.completedFilter(studentId, filters);
    // Only allowlisted identifiers reach `sql.raw`.
    const column = {
      submittedAt: 'pa.completed_at',
      score: 'coalesce(pa.score, pa.correct_count)',
      percentage: 'pa.score_percentage',
    }[sort.by];
    const direction = sort.order === 'asc' ? 'asc' : 'desc';
    const [rows, count] = await Promise.all([
      sql<CompletedRow>`
        select pa.id, pa.category_id, c.name as category_name, pa.completed_at,
          pa.total_questions, pa.correct_count, pa.answered_count, pa.score, pa.total_marks,
          pa.score_percentage, pa.time_taken_seconds, pa.auto_submitted
        from practice_attempts pa
        left join student_categories c on c.id = pa.category_id
        where ${where}
        order by ${sql.raw(column)} ${sql.raw(direction)} nulls last, pa.completed_at desc, pa.id
        limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: string }>`
        select count(*) as total from practice_attempts pa where ${where}
      `.execute(this.db),
    ]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  /** Totals over every completed attempt matching the filters (not just one page). */
  async summarize(studentId: string, filters: HistoryFilters) {
    const where = this.completedFilter(studentId, filters);
    const result = await sql<{
      total: string;
      average: string | null;
      best: string | null;
      latest: string | null;
      average_time: string | null;
    }>`
      select count(*) as total,
        avg(pa.score_percentage) as average,
        max(pa.score_percentage) as best,
        (select p2.score_percentage from practice_attempts p2 where ${this.completedFilter(studentId, filters, 'p2')}
          order by p2.completed_at desc, p2.id limit 1) as latest,
        avg(pa.time_taken_seconds) as average_time
      from practice_attempts pa where ${where}
    `.execute(this.db);
    const [row] = result.rows;
    return {
      total: Number(row?.total ?? 0),
      average: row?.average == null ? null : Number(row.average),
      best: row?.best == null ? null : Number(row.best),
      latest: row?.latest == null ? null : Number(row.latest),
      averageTime: row?.average_time == null ? null : Number(row.average_time),
    };
  }

  /** The most recent completed attempts matching the filters, oldest first (for the trend). */
  async trend(studentId: string, filters: HistoryFilters, limit: number) {
    const where = this.completedFilter(studentId, filters);
    const rows = await sql<{
      id: string;
      completed_at: Date;
      score_percentage: string | null;
      score: string | null;
      total_marks: string | null;
      correct_count: number | null;
      total_questions: number | null;
    }>`
      select pa.id, pa.completed_at, pa.score_percentage, pa.score, pa.total_marks,
        pa.correct_count, pa.total_questions
      from practice_attempts pa where ${where}
      order by pa.completed_at desc, pa.id desc limit ${limit}
    `.execute(this.db);
    return rows.rows.reverse();
  }

  /**
   * Per-topic totals over the questions of the student's completed attempts. Topics are the
   * `questions.topic` text, compared ignoring case and surrounding spaces; questions without one
   * are not included.
   */
  async topicStats(studentId: string, filters: HistoryFilters) {
    const where = this.completedFilter(studentId, filters);
    const result = await sql<{
      label: string;
      total: string;
      correct: string;
      incorrect: string;
      unanswered: string;
      attempts: string;
    }>`
      select min(btrim(q.topic)) as label,
        count(*) as total,
        count(*) filter (where pq.action = 'ANSWER' and pq.is_correct is true) as correct,
        count(*) filter (where pq.action = 'ANSWER' and pq.is_correct is not true) as incorrect,
        count(*) filter (where pq.action is distinct from 'ANSWER') as unanswered,
        count(distinct pq.attempt_id) as attempts
      from practice_attempt_questions pq
      join practice_attempts pa on pa.id = pq.attempt_id
      join questions q on q.id = pq.question_id
      where ${where} and q.topic is not null and btrim(q.topic) <> ''
      group by lower(btrim(q.topic))
    `.execute(this.db);
    return result.rows.map((row) => ({
      topic: row.label,
      total: Number(row.total),
      correct: Number(row.correct),
      incorrect: Number(row.incorrect),
      unanswered: Number(row.unanswered),
      attempts: Number(row.attempts),
    }));
  }

  private completedFilter(studentId: string, filters: HistoryFilters, alias = 'pa') {
    const column = (name: string) => sql.raw(`${alias}.${name}`);
    const parts = [
      sql`${column('student_id')} = ${studentId}`,
      sql`${column('status')} = 'COMPLETED'`,
    ];
    if (filters.categoryId) parts.push(sql`${column('category_id')} = ${filters.categoryId}`);
    if (filters.from) {
      parts.push(
        sql`${column('completed_at')} >= (${filters.from}::date::timestamp at time zone ${filters.timeZone})`,
      );
    }
    if (filters.to) {
      parts.push(
        sql`${column('completed_at')} < ((${filters.to}::date + 1)::timestamp at time zone ${filters.timeZone})`,
      );
    }
    return sql.join(parts, sql` and `);
  }

  async recordAnswer(
    attemptId: string,
    order: number,
    values: {
      action: 'ANSWER' | 'SKIP';
      selected_option_id: string | null;
      answer_text: string | null;
      is_correct: boolean | null;
      answered_at: Date;
      time_taken_seconds: number;
    },
  ): Promise<void> {
    await this.db
      .updateTable('practice_attempt_questions')
      .set(values)
      .where('attempt_id', '=', attemptId)
      .where('question_order', '=', order)
      .execute();
  }
}
