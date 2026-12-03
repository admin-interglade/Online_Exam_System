import type { DbExecutor } from '../../database/transaction.js';

/** Data access for schools. Every query is scoped to one organization. */
export class SchoolsRepository {
  constructor(private readonly db: DbExecutor) {}

  /** Active schools of the organization, by name. Bounded by `limit`. */
  listActive(organizationId: string, limit: number) {
    return this.db
      .selectFrom('schools')
      .select(['id', 'name', 'city'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('name')
      .orderBy('id')
      .limit(limit)
      .execute();
  }

  findActiveById(organizationId: string, id: string) {
    return this.db
      .selectFrom('schools')
      .select(['id', 'name'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  /** Owning organization of a school, whatever its status. For tenant guards. */
  findTenant(id: string) {
    return this.db
      .selectFrom('schools')
      .select(['id', 'organization_id'])
      .where('id', '=', id)
      .executeTakeFirst();
  }
}
