import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { ConfigStatusValue, DatePeriod } from './fee-configuration.rules.js';

export interface FeeFilters {
  readonly categoryId?: string | undefined;
  readonly examCycleId?: string | undefined;
  readonly status?: ConfigStatusValue | undefined;
}

export interface FeeValues {
  readonly category_id: string;
  readonly exam_cycle_id: string;
  readonly registration_fee: string;
  readonly reattempt_fee: string;
  readonly effective_from: string;
  readonly effective_to: string | null;
  readonly status: ConfigStatusValue;
}

/** Data access for fee configurations. Every query is scoped to one organization. */
export class FeeConfigurationRepository {
  constructor(private readonly db: DbExecutor) {}

  private base(organizationId: string) {
    return this.db
      .selectFrom('fee_configurations')
      .leftJoin('student_categories', (join) =>
        join
          .onRef('student_categories.id', '=', 'fee_configurations.category_id')
          .onRef('student_categories.organization_id', '=', 'fee_configurations.organization_id'),
      )
      .where('fee_configurations.organization_id', '=', organizationId);
  }

  private withColumns(query: ReturnType<FeeConfigurationRepository['base']>) {
    return query.select([
      'fee_configurations.id',
      'fee_configurations.category_id',
      'student_categories.name as category_name',
      'fee_configurations.exam_cycle_id',
      'fee_configurations.registration_fee',
      'fee_configurations.reattempt_fee',
      'fee_configurations.currency',
      sql<string>`to_char(fee_configurations.effective_from, 'YYYY-MM-DD')`.as('effective_from'),
      sql<string | null>`to_char(fee_configurations.effective_to, 'YYYY-MM-DD')`.as('effective_to'),
      'fee_configurations.status',
      'fee_configurations.created_at',
      'fee_configurations.updated_at',
    ]);
  }

  private filtered(organizationId: string, filter: FeeFilters) {
    let query = this.base(organizationId);
    if (filter.categoryId)
      query = query.where('fee_configurations.category_id', '=', filter.categoryId);
    if (filter.examCycleId) {
      query = query.where('fee_configurations.exam_cycle_id', '=', filter.examCycleId);
    }
    if (filter.status) query = query.where('fee_configurations.status', '=', filter.status);
    return query;
  }

  async list(organizationId: string, filter: FeeFilters, page: { limit: number; offset: number }) {
    const [rows, count] = await Promise.all([
      this.withColumns(this.filtered(organizationId, filter))
        .orderBy('fee_configurations.effective_from', 'desc')
        .orderBy('fee_configurations.created_at', 'desc')
        .orderBy('fee_configurations.id')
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
    return this.withColumns(this.base(organizationId))
      .where('fee_configurations.id', '=', id)
      .executeTakeFirst();
  }

  /** Locks the row for the rest of the transaction. */
  lockById(organizationId: string, id: string) {
    return this.db
      .selectFrom('fee_configurations')
      .select([
        'id',
        'category_id',
        'exam_cycle_id',
        'status',
        'updated_at',
        sql<string>`to_char(effective_from, 'YYYY-MM-DD')`.as('effective_from'),
        sql<string | null>`to_char(effective_to, 'YYYY-MM-DD')`.as('effective_to'),
      ])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
  }

  /** Transaction-scoped advisory lock (released at commit / rollback). */
  async advisoryLock(key: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(this.db);
  }

  async categoryExists(organizationId: string, categoryId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('student_categories')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where('id', '=', categoryId)
      .executeTakeFirst();
    return row !== undefined;
  }

  /**
   * ACTIVE fees of the same category and cycle whose period shares a day with `period`
   * (null end = open-ended), excluding `exceptId`.
   */
  findOverlapping(
    organizationId: string,
    categoryId: string,
    examCycleId: string,
    period: DatePeriod,
    exceptId?: string,
  ) {
    let query = this.db
      .selectFrom('fee_configurations')
      .select([
        'id',
        sql<string>`to_char(effective_from, 'YYYY-MM-DD')`.as('effective_from'),
        sql<string | null>`to_char(effective_to, 'YYYY-MM-DD')`.as('effective_to'),
      ])
      .where('organization_id', '=', organizationId)
      .where('category_id', '=', categoryId)
      .where('exam_cycle_id', '=', examCycleId)
      .where('status', '=', 'ACTIVE')
      .where(sql<boolean>`(effective_to is null or effective_to >= ${period.from}::date)`);
    if (period.to !== null) {
      query = query.where(sql<boolean>`effective_from <= ${period.to}::date`);
    }
    if (exceptId) query = query.where('id', '!=', exceptId);
    return query.orderBy('effective_from').limit(5).execute();
  }

  async insert(
    organizationId: string,
    userId: string,
    values: FeeValues & { currency: string },
  ): Promise<string> {
    const row = await this.db
      .insertInto('fee_configurations')
      .values({
        ...values,
        organization_id: organizationId,
        created_by: userId,
        updated_by: userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async update(
    organizationId: string,
    id: string,
    values: Partial<FeeValues> & { updated_by: string },
  ): Promise<void> {
    await this.db
      .updateTable('fee_configurations')
      .set(values)
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .execute();
  }

  listCategories(organizationId: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name', 'is_active'])
      .where('organization_id', '=', organizationId)
      .orderBy('name')
      .orderBy('id')
      .execute();
  }

  async listExamCycles(organizationId: string): Promise<string[]> {
    const rows = await this.db
      .selectFrom('fee_configurations')
      .select('exam_cycle_id')
      .distinct()
      .where('organization_id', '=', organizationId)
      .orderBy('exam_cycle_id', 'desc')
      .limit(200)
      .execute();
    return rows.map((row) => row.exam_cycle_id);
  }
}
