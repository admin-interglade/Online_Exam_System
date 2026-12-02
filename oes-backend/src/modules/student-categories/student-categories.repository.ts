import type { DbExecutor } from '../../database/transaction.js';

/** Data access for student categories. Every query is scoped to one organization. */
export class StudentCategoriesRepository {
  constructor(private readonly db: DbExecutor) {}

  /**
   * Active categories whose inclusive age AND grade ranges contain the given values. At most
   * two rows are read: the caller only needs to know whether exactly one matched.
   */
  findMatching(organizationId: string, age: number, grade: number) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .where('min_age', '<=', age)
      .where('max_age', '>=', age)
      .where('min_grade', '<=', grade)
      .where('max_grade', '>=', grade)
      .orderBy('id')
      .limit(2)
      .execute();
  }
}
