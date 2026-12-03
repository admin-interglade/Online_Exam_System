import type { DbExecutor } from '../../database/transaction.js';

import type { NewOrganizationRow, OrganizationRow } from './organizations.tables.js';

/** Data access for organizations. */
export class OrganizationsRepository {
  constructor(private readonly db: DbExecutor) {}

  findById(id: string): Promise<OrganizationRow | undefined> {
    return this.db.selectFrom('organizations').selectAll().where('id', '=', id).executeTakeFirst();
  }

  create(values: NewOrganizationRow): Promise<OrganizationRow> {
    return this.db
      .insertInto('organizations')
      .values(values)
      .returningAll()
      .executeTakeFirstOrThrow();
  }
}
