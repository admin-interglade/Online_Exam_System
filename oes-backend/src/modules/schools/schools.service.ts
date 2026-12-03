import type { TenantRef } from '../../common/security/tenant.js';
import type { DbExecutor } from '../../database/transaction.js';

import { SchoolsRepository } from './schools.repository.js';

/** Upper bound for option lists, so a misconfiguration can never return an unbounded list. */
export const MAX_SCHOOL_OPTIONS = 2000;

export interface SchoolOption {
  readonly id: string;
  readonly name: string;
  readonly city: string | null;
}

/**
 * Read-only school lookups for other modules. School management (create, edit, deactivate)
 * belongs to a later Portal Admin ticket.
 */
export class SchoolsService {
  constructor(private readonly db: DbExecutor) {}

  /** Active schools a student can choose from at registration, sorted by name. */
  listActiveOptions(organizationId: string): Promise<SchoolOption[]> {
    return new SchoolsRepository(this.db).listActive(organizationId, MAX_SCHOOL_OPTIONS);
  }

  /** True when `schoolId` is an active school of the organization. Pass `trx` to read in one. */
  async isActiveSchool(organizationId: string, schoolId: string, trx?: DbExecutor) {
    const row = await new SchoolsRepository(trx ?? this.db).findActiveById(
      organizationId,
      schoolId,
    );
    return row !== undefined;
  }

  /** The tenant that owns a school, or `null` when it does not exist (for `requireTenantAccess`). */
  async tenantOf(schoolId: string): Promise<TenantRef | null> {
    const row = await new SchoolsRepository(this.db).findTenant(schoolId);
    return row ? { organizationId: row.organization_id, schoolId: row.id } : null;
  }
}
