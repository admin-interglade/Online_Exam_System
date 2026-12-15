import { type ExpressionBuilder, sql } from 'kysely';

import type { Database } from '../../database/schema.js';
import type { DbExecutor } from '../../database/transaction.js';

import { escapeLike, type ReviewStatus } from './question-bank.rules.js';

export interface QuestionFilters {
  readonly reviewStatus?: ReviewStatus | undefined;
  readonly categoryId?: string | undefined;
  readonly examLevelId?: string | undefined;
  readonly usableAtLevelId?: string | undefined;
  readonly difficulty?: 'EASY' | 'MEDIUM' | 'HARD' | undefined;
  /** Normalized (trimmed, lower-case) topics; empty means any topic. */
  readonly topics: readonly string[];
  readonly importId?: string | undefined;
  readonly q?: string | undefined;
  readonly isActive?: boolean | undefined;
}

type Eb = ExpressionBuilder<Database, 'questions'>;

/** The columns of a list item (joined names included). */
const SUMMARY_COLUMNS = [
  'questions.id',
  'questions.stem',
  'questions.type',
  'questions.category_id',
  'c.name as category_name',
  'questions.exam_level_id',
  'l.name as level_name',
  'questions.difficulty',
  'questions.topic',
  'questions.default_marks',
  'questions.review_status',
  'questions.is_active',
  'questions.metadata',
  'questions.created_at',
  'questions.updated_at',
] as const;

/** Data access for question bank review. Every query is scoped to one organization. */
export class QuestionBankRepository {
  constructor(private readonly db: DbExecutor) {}

  private base(organizationId: string) {
    return this.db
      .selectFrom('questions')
      .leftJoin('student_categories as c', 'c.id', 'questions.category_id')
      .leftJoin('exam_levels as l', 'l.id', 'questions.exam_level_id')
      .where('questions.organization_id', '=', organizationId);
  }

  private static filter(eb: Eb, filters: QuestionFilters) {
    const conditions = [];
    if (filters.reviewStatus)
      conditions.push(eb('questions.review_status', '=', filters.reviewStatus));
    if (filters.categoryId) conditions.push(eb('questions.category_id', '=', filters.categoryId));
    if (filters.examLevelId) {
      conditions.push(eb('questions.exam_level_id', '=', filters.examLevelId));
    } else if (filters.usableAtLevelId) {
      conditions.push(
        eb.or([
          eb('questions.exam_level_id', 'is', null),
          eb('questions.exam_level_id', '=', filters.usableAtLevelId),
        ]),
      );
    }
    if (filters.difficulty) conditions.push(eb('questions.difficulty', '=', filters.difficulty));
    if (filters.topics.length > 0) {
      conditions.push(
        sql<boolean>`lower(btrim(questions.topic)) = any(${[...filters.topics]}::text[])`,
      );
    }
    if (filters.importId) {
      conditions.push(sql<boolean>`questions.metadata ->> 'importId' = ${filters.importId}`);
    }
    if (filters.q) {
      conditions.push(sql<boolean>`questions.stem ilike ${`%${escapeLike(filters.q)}%`}`);
    }
    if (filters.isActive !== undefined) {
      conditions.push(eb('questions.is_active', '=', filters.isActive));
    }
    return eb.and(conditions);
  }

  async list(
    organizationId: string,
    filters: QuestionFilters,
    page: { limit: number; offset: number },
  ) {
    const where = (eb: Eb) => QuestionBankRepository.filter(eb, filters);
    const [rows, total] = await Promise.all([
      this.base(organizationId)
        .select([...SUMMARY_COLUMNS])
        .where(where)
        .orderBy('questions.created_at', 'desc')
        .orderBy('questions.id')
        .limit(page.limit)
        .offset(page.offset)
        .execute(),
      this.db
        .selectFrom('questions')
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .where('questions.organization_id', '=', organizationId)
        .where(where)
        .executeTakeFirstOrThrow(),
    ]);
    return { rows, total: Number(total.total) };
  }

  findById(organizationId: string, id: string) {
    return this.base(organizationId)
      .leftJoin('users as r', 'r.id', 'questions.reviewed_by')
      .select([
        ...SUMMARY_COLUMNS,
        'questions.explanation',
        'questions.answer_key',
        'questions.media_storage_key',
        'questions.reviewed_by',
        'r.display_name as reviewer_name',
        'r.email as reviewer_email',
        'questions.reviewed_at',
        'questions.review_reason',
      ])
      .where('questions.id', '=', id)
      .executeTakeFirst();
  }

  listOptions(questionId: string) {
    return this.db
      .selectFrom('question_options')
      .select(['position', 'label', 'is_correct'])
      .where('question_id', '=', questionId)
      .orderBy('position')
      .execute();
  }

  /** Locks one question of the organization for an edit (released at commit). */
  lockOne(organizationId: string, id: string) {
    return this.db
      .selectFrom('questions')
      .select(['id', 'review_status', 'updated_at'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
  }

  /** Locks the organization's questions among `ids`, in a stable order (no deadlocks). */
  lockMany(organizationId: string, ids: readonly string[]) {
    return this.db
      .selectFrom('questions')
      .select(['id', 'review_status'])
      .where('organization_id', '=', organizationId)
      .where('id', 'in', [...ids])
      .orderBy('id')
      .forUpdate()
      .execute();
  }

  async applyReview(
    ids: readonly string[],
    values: { status: 'APPROVED' | 'REJECTED'; userId: string; reason: string | null },
  ): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .updateTable('questions')
      .set({
        review_status: values.status,
        reviewed_by: values.userId,
        reviewed_at: sql<Date>`now()`,
        review_reason: values.reason,
        updated_by: values.userId,
      })
      .where('id', 'in', [...ids])
      .execute();
  }

  async update(
    id: string,
    values: {
      stem?: string;
      explanation?: string | null;
      difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
      topic?: string | null;
      exam_level_id?: string | null;
      default_marks?: number;
      is_active?: boolean;
      updated_by: string;
    },
  ): Promise<void> {
    await this.db.updateTable('questions').set(values).where('id', '=', id).execute();
  }

  findLevel(organizationId: string, id: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'is_active'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  listCategories(organizationId: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'code', 'name', 'is_active'])
      .where('organization_id', '=', organizationId)
      .orderBy('name')
      .limit(500)
      .execute();
  }

  listLevels(organizationId: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'code', 'name', 'is_active'])
      .where('organization_id', '=', organizationId)
      .orderBy('sequence')
      .limit(100)
      .execute();
  }

  /** Distinct topics as written (first spelling of each normalized topic). */
  async listTopics(organizationId: string, limit: number): Promise<string[]> {
    const result = await sql<{ topic: string }>`
      select min(btrim(topic)) as topic
      from questions
      where organization_id = ${organizationId} and topic is not null and btrim(topic) <> ''
      group by lower(btrim(topic))
      order by 1
      limit ${limit}
    `.execute(this.db);
    return result.rows.map((row) => row.topic);
  }

  async statusCounts(organizationId: string) {
    return this.db
      .selectFrom('questions')
      .select(['review_status', (eb) => eb.fn.countAll<string>().as('count')])
      .where('organization_id', '=', organizationId)
      .groupBy('review_status')
      .execute();
  }
}
