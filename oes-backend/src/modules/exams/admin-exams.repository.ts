import type { DbExecutor } from '../../database/transaction.js';

const EXAM_COLUMNS = [
  'exams.id',
  'exams.code',
  'exams.title',
  'exams.description',
  'exams.status',
  'exams.category_id',
  'exams.exam_level_id',
  'exams.age_min',
  'exams.age_max',
  'exams.duration_minutes',
  'exams.total_marks',
  'exams.pass_marks',
  'exams.template_version_id',
  'exams.fee_required_for_first_attempt',
  'exams.mobile_exam_allowed',
  'exams.created_at',
  'exams.updated_at',
  'student_categories.name as category_name',
  'student_categories.min_age as category_min_age',
  'student_categories.max_age as category_max_age',
  'student_categories.min_grade as category_min_grade',
  'student_categories.max_grade as category_max_grade',
  'student_categories.is_active as category_is_active',
  'practice_test_config.daily_limit as practice_daily_limit',
  'practice_test_config.limit_enabled as practice_limit_enabled',
  'exam_template_versions.template_id as template_id',
  'exam_template_versions.version_number as template_version_number',
  'exam_template_versions.name as template_name',
  'exam_template_versions.template_type as template_type',
  'exam_template_versions.status as template_status',
] as const;

/** Data access for exam configuration (R20-R22). Every query is scoped to one organization. */
export class AdminExamsRepository {
  constructor(private readonly db: DbExecutor) {}

  /** An exam with its category, or `undefined`. */
  findById(organizationId: string, id: string) {
    return this.db
      .selectFrom('exams')
      .innerJoin('student_categories', 'student_categories.id', 'exams.category_id')
      .leftJoin('practice_test_config', (join) =>
        join
          .onRef('practice_test_config.category_id', '=', 'exams.category_id')
          .onRef('practice_test_config.organization_id', '=', 'exams.organization_id'),
      )
      .leftJoin('exam_template_versions', 'exam_template_versions.id', 'exams.template_version_id')
      .select(EXAM_COLUMNS)
      .where('exams.organization_id', '=', organizationId)
      .where('exams.id', '=', id)
      .executeTakeFirst();
  }

  /** Locks the exam row for the rest of the transaction. */
  lockById(organizationId: string, id: string) {
    return this.db
      .selectFrom('exams')
      .select(['id', 'status', 'updated_at', 'template_version_id'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
  }

  /** A template version of the organization, or `undefined`. */
  findTemplateVersion(organizationId: string, id: string) {
    return this.db
      .selectFrom('exam_template_versions')
      .select(['id', 'category_id', 'exam_level_id', 'status', 'template_type'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  findCategory(organizationId: string, id: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name', 'is_active', 'min_age', 'max_age'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  /** Sets the category's practice daily-limit override (created on first use). */
  async upsertPracticeLimit(
    organizationId: string,
    categoryId: string,
    values: { daily_limit: number | null; limit_enabled: boolean; updated_by: string },
  ): Promise<void> {
    await this.db
      .insertInto('practice_test_config')
      .values({ organization_id: organizationId, category_id: categoryId, ...values })
      .onConflict((conflict) =>
        conflict.columns(['organization_id', 'category_id']).doUpdateSet(values),
      )
      .execute();
  }

  async levelExists(organizationId: string, id: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('exam_levels')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
    return row !== undefined;
  }

  async insert(values: {
    organization_id: string;
    category_id: string;
    exam_level_id: string;
    code: string;
    title: string;
    description: string | null;
    age_min: number | null;
    age_max: number | null;
    duration_minutes: number;
    total_marks: number;
    pass_marks: number | null;
    template_version_id: string | null;
    mobile_exam_allowed: boolean;
    created_by: string;
    updated_by: string;
  }): Promise<string> {
    const row = await this.db
      .insertInto('exams')
      .values({ ...values, status: 'DRAFT' })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async update(
    organizationId: string,
    id: string,
    values: {
      category_id?: string;
      exam_level_id?: string;
      title?: string;
      description?: string | null;
      age_min?: number | null;
      age_max?: number | null;
      duration_minutes?: number;
      total_marks?: number;
      pass_marks?: number | null;
      template_version_id?: string | null;
      fee_required_for_first_attempt?: boolean;
      mobile_exam_allowed?: boolean;
      updated_by: string;
    },
  ): Promise<void> {
    await this.db
      .updateTable('exams')
      .set(values)
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .execute();
  }
}
