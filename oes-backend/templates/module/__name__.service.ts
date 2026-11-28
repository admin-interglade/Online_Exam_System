import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import {
  buildPageMeta,
  type PaginationQuery,
  toLimitOffset,
} from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { __Name__Repository } from './__name__.repository.js';
import type { __Name__Dto, Create__Name__Body } from './__name__.schemas.js';
import type { __Name__Row } from './__name__.tables.js';

function toDto(row: __Name__Row): __Name__Dto {
  return {
    id: row.id,
    name: row.name,
    schoolId: row.school_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Business rules and transaction boundaries. Knows nothing about HTTP. */
export class __Name__Service {
  constructor(private readonly deps: { readonly db: Kysely<Database>; readonly audit: Auditor }) {}

  async get(principal: Principal, id: string): Promise<__Name__Dto> {
    const row = await new __Name__Repository(this.deps.db).findById(requireTenant(principal), id);
    if (!row) throw AppError.notFound('__name__');
    return toDto(row);
  }

  async list(principal: Principal, query: PaginationQuery) {
    const { rows, total } = await new __Name__Repository(this.deps.db).list(
      requireTenant(principal),
      toLimitOffset(query),
    );
    return { items: rows.map(toDto), pagination: buildPageMeta(query, total) };
  }

  async create(principal: Principal, input: Create__Name__Body): Promise<__Name__Dto> {
    const tenant = requireTenant(principal);
    const row = await withTransaction(this.deps.db, (trx) =>
      new __Name__Repository(trx).create({
        organization_id: tenant.organizationId,
        school_id: tenant.schoolId ?? null,
        name: input.name,
      }),
    );
    await this.deps.audit.record({
      action: '__name__.record.created',
      outcome: 'success',
      resource: { type: '__name__', id: row.id },
    });
    return toDto(row);
  }
}
