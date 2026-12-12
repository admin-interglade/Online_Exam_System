import { type ExpressionBuilder, sql } from 'kysely';

import type { Database } from '../../database/schema.js';
import type { DbExecutor } from '../../database/transaction.js';

import type { NewStudentCategoryRow } from './student-categories.tables.js';
import type { CategoryRanges, CategoryStatus } from './student-category-rules.js';

export interface CategoryFilters {
  readonly q?: string | undefined;
  readonly status?: CategoryStatus | undefined;
  readonly age?: number | undefined;
  readonly grade?: number | undefined;
}

type Eb = ExpressionBuilder<Database, 'student_categories'>;

/** Escapes `%`, `_` and the escape character so user text is matched literally by ILIKE. */
const likePattern = (value: string) => `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

const SELECTED = [
  'student_categories.id',
  'student_categories.code',
  'student_categories.name',
  'student_categories.min_age',
  'student_categories.max_age',
  'student_categories.min_grade',
  'student_categories.max_grade',
  'student_categories.priority',
  'student_categories.is_active',
  'student_categories.created_at',
  'student_categories.updated_at',
] as const;

/** Data access for category management. Every query is scoped to one organization. */
export class CategoryManagementRepository {
  constructor(private readonly db: DbExecutor) {}

  private withDetails(query: ReturnType<CategoryManagementRepository['base']>) {
    return query
      .select(SELECTED)
      .select(
        sql<string | null>`to_char(student_categories.age_cutoff_date, 'YYYY-MM-DD')`.as(
          'age_cutoff_date',
        ),
      )
      .select((eb: Eb) => [
        eb
          .selectFrom('exams')
          .select((e) => e.fn.countAll<string>().as('n'))
          .whereRef('exams.category_id', '=', 'student_categories.id')
          .as('exam_count'),
        eb
          .selectFrom('student_profiles')
          .select((e) => e.fn.countAll<string>().as('n'))
          .whereRef('student_profiles.category_id', '=', 'student_categories.id')
          .as('student_count'),
      ]);
  }

  private base(organizationId: string) {
    return this.db
      .selectFrom('student_categories')
      .where('student_categories.organization_id', '=', organizationId);
  }

  private filtered(organizationId: string, filter: CategoryFilters) {
    let query = this.base(organizationId);
    if (filter.q) {
      const pattern = likePattern(filter.q);
      query = query.where((eb) =>
        eb.or([
          sql<boolean>`student_categories.name ilike ${pattern} escape '\\'`,
          sql<boolean>`student_categories.code ilike ${pattern} escape '\\'`,
        ]),
      );
    }
    if (filter.status) {
      query = query.where('student_categories.is_active', '=', filter.status === 'ACTIVE');
    }
    if (filter.age !== undefined) {
      query = query
        .where('student_categories.min_age', '<=', filter.age)
        .where('student_categories.max_age', '>=', filter.age);
    }
    if (filter.grade !== undefined) {
      query = query
        .where('student_categories.min_grade', '<=', filter.grade)
        .where('student_categories.max_grade', '>=', filter.grade);
    }
    return query;
  }

  async list(
    organizationId: string,
    filter: CategoryFilters,
    page: { limit: number; offset: number },
  ) {
    const [rows, count] = await Promise.all([
      this.withDetails(this.filtered(organizationId, filter))
        .orderBy('student_categories.min_grade')
        .orderBy('student_categories.min_age')
        .orderBy('student_categories.name')
        .orderBy('student_categories.id')
        .limit(page.limit)
        .offset(page.offset)
        .execute(),
      this.filtered(organizationId, filter)
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow(),
    ]);
    return { rows, total: Number(count.total) };
  }

  findById(organizationId: string, id: string) {
    return this.withDetails(this.base(organizationId))
      .where('student_categories.id', '=', id)
      .executeTakeFirst();
  }

  /** Locks the row for the rest of the transaction. */
  lockById(organizationId: string, id: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'is_active', 'updated_at'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
  }

  /** The exams of a category (their publication status), newest first. */
  listExams(organizationId: string, categoryId: string, limit: number) {
    return this.db
      .selectFrom('exams')
      .select(['id', 'title', 'status'])
      .where('organization_id', '=', organizationId)
      .where('category_id', '=', categoryId)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(limit)
      .execute();
  }

  /** Serializes configuration changes of one organization (released at commit). */
  async lockOrganization(organizationId: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`student-categories:${organizationId}`}, 0))`.execute(
      this.db,
    );
  }

  /**
   * Active categories of the organization whose age AND grade ranges intersect `ranges`,
   * excluding `exceptId` (the category being changed).
   */
  findOverlapping(organizationId: string, ranges: CategoryRanges, exceptId?: string) {
    let query = this.db
      .selectFrom('student_categories')
      .select(['id', 'name', 'min_age', 'max_age', 'min_grade', 'max_grade'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .where('min_age', '<=', ranges.maxAge)
      .where('max_age', '>=', ranges.minAge)
      .where('min_grade', '<=', ranges.maxGrade)
      .where('max_grade', '>=', ranges.minGrade)
      .orderBy('min_grade')
      .orderBy('min_age')
      .limit(5);
    if (exceptId) query = query.where('id', '!=', exceptId);
    return query.execute();
  }

  async nameExists(organizationId: string, name: string, exceptId?: string): Promise<boolean> {
    let query = this.db
      .selectFrom('student_categories')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where(sql<boolean>`lower(name) = lower(${name})`);
    if (exceptId) query = query.where('id', '!=', exceptId);
    return (await query.limit(1).executeTakeFirst()) !== undefined;
  }

  async codeExists(organizationId: string, code: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('student_categories')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where('code', '=', code)
      .executeTakeFirst();
    return row !== undefined;
  }

  async insert(values: NewStudentCategoryRow): Promise<string> {
    const row = await this.db
      .insertInto('student_categories')
      .values(values)
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async update(
    organizationId: string,
    id: string,
    values: {
      name?: string;
      min_age?: number;
      max_age?: number;
      min_grade?: number;
      max_grade?: number;
      age_cutoff_date?: string | null;
      priority?: number;
      is_active?: boolean;
      updated_by: string;
    },
  ): Promise<void> {
    await this.db
      .updateTable('student_categories')
      .set(values)
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .execute();
  }
}
