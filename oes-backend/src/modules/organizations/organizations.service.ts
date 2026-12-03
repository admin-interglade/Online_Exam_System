import type { DbExecutor } from '../../database/transaction.js';

import { OrganizationsRepository } from './organizations.repository.js';

export interface OrganizationSummary {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly isActive: boolean;
}

/**
 * Read-only organization lookups for other modules. Organization management (Organization
 * Admin screens) comes with its own ticket; organizations are created by migration backfill,
 * the seed, or `npm run org:create`.
 */
export class OrganizationsService {
  constructor(private readonly db: DbExecutor) {}

  async findById(id: string, trx?: DbExecutor): Promise<OrganizationSummary | null> {
    const row = await new OrganizationsRepository(trx ?? this.db).findById(id);
    return row ? { id: row.id, code: row.code, name: row.name, isActive: row.is_active } : null;
  }

  /** True when `id` is an existing, active organization. */
  async isActive(id: string, trx?: DbExecutor): Promise<boolean> {
    return (await this.findById(id, trx))?.isActive === true;
  }
}
