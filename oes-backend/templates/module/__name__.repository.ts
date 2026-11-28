import type { TenantRef } from '../../common/security/tenant.js';
import type { DbExecutor } from '../../database/transaction.js';
import type { __Name__Row, New__Name__Row } from './__name__.tables.js';

/**
 * Data access only: no business rules, no HTTP concerns. Every read is tenant-scoped here,
 * so a service cannot forget it. Pass a transaction (`trx`) to take part in one.
 */
export class __Name__Repository {
  constructor(private readonly db: DbExecutor) {}

  private scoped(tenant: TenantRef) {
    let query = this.db
      .selectFrom('__table__')
      .where('organization_id', '=', tenant.organizationId);
    if (tenant.schoolId != null) query = query.where('school_id', '=', tenant.schoolId);
    return query;
  }

  findById(tenant: TenantRef, id: string): Promise<__Name__Row | undefined> {
    return this.scoped(tenant).selectAll().where('id', '=', id).executeTakeFirst();
  }

  async list(tenant: TenantRef, page: { limit: number; offset: number }) {
    const [rows, count] = await Promise.all([
      this.scoped(tenant)
        .selectAll()
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .limit(page.limit)
        .offset(page.offset)
        .execute(),
      this.scoped(tenant)
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .executeTakeFirstOrThrow(),
    ]);
    return { rows, total: Number(count.total) };
  }

  create(values: New__Name__Row): Promise<__Name__Row> {
    return this.db.insertInto('__table__').values(values).returningAll().executeTakeFirstOrThrow();
  }
}
