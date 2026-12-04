import type { DbExecutor } from '../../database/transaction.js';

/** Upper bound on categories read at once; an organization has a handful. */
const MAX_CATEGORIES = 200;

/** Data access for student categories. Every query is scoped to one organization. */
export class StudentCategoriesRepository {
  constructor(private readonly db: DbExecutor) {}

  /** Active categories whose inclusive age AND grade ranges contain the given values. */
  findMatching(organizationId: string, age: number, grade: number) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name', 'priority', 'min_age', 'max_age', 'min_grade', 'max_grade'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .where('min_age', '<=', age)
      .where('max_age', '>=', age)
      .where('min_grade', '<=', grade)
      .where('max_grade', '>=', grade)
      .orderBy('priority')
      .orderBy('id')
      .limit(MAX_CATEGORIES)
      .execute();
  }

  /** Every active category with its ranges and priority (to match many students at once). */
  listActiveRanges(organizationId: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name', 'priority', 'min_age', 'max_age', 'min_grade', 'max_grade'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('priority')
      .orderBy('id')
      .limit(MAX_CATEGORIES)
      .execute();
  }

  /** Active categories with their public age/grade ranges, youngest first. */
  listActive(organizationId: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name', 'min_age', 'max_age', 'min_grade', 'max_grade'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('min_grade')
      .orderBy('min_age')
      .orderBy('name')
      .limit(MAX_CATEGORIES)
      .execute();
  }
}
