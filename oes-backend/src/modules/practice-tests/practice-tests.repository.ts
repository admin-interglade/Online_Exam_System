import { type Insertable, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';
import type { PracticeAttemptsTable } from '../student-dashboard/student-dashboard.tables.js';

import type { PracticeAttemptQuestionsTable } from './practice-tests.tables.js';

type NewAttempt = Insertable<PracticeAttemptsTable>;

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

  /** `count` random eligible question ids (random order). */
  async draw(organizationId: string, categoryId: string, count: number): Promise<string[]> {
    const rows = await this.db
      .selectFrom('questions')
      .select('questions.id')
      .where('organization_id', '=', organizationId)
      .where('category_id', '=', categoryId)
      .where(eligible)
      .orderBy(sql`random()`)
      .limit(count)
      .execute();
    return rows.map((row) => row.id);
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

  async insertAttempt(values: NewAttempt): Promise<void> {
    await this.db.insertInto('practice_attempts').values(values).execute();
  }

  async insertQuestions(values: readonly PracticeAttemptQuestionsTable[]): Promise<void> {
    if (values.length === 0) return;
    await this.db
      .insertInto('practice_attempt_questions')
      .values([...values])
      .execute();
  }

  /** Locks the student's own attempt for the rest of the transaction. */
  lockAttempt(id: string, studentId: string) {
    return this.db
      .selectFrom('practice_attempts')
      .selectAll()
      .where('id', '=', id)
      .where('student_id', '=', studentId)
      .forUpdate()
      .executeTakeFirst();
  }

  findAttempt(id: string, studentId: string) {
    return this.db
      .selectFrom('practice_attempts')
      .selectAll()
      .where('id', '=', id)
      .where('student_id', '=', studentId)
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
      correct_count?: number;
      answered_count?: number;
      time_taken_seconds?: number;
      auto_submitted?: boolean;
    },
  ): Promise<void> {
    await this.db.updateTable('practice_attempts').set(values).where('id', '=', id).execute();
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
