import { type ExpressionBuilder, sql } from 'kysely';

import type { Database } from '../../database/schema.js';
import type { DbExecutor } from '../../database/transaction.js';

import { escapeLikePattern, type SchoolBoard, type SchoolStatus } from './school-rules.js';
import type { NewSchoolRow, SchoolUpdate } from './schools.tables.js';

export interface SchoolFilters {
  readonly q?: string | undefined;
  readonly status?: SchoolStatus | undefined;
  readonly board?: SchoolBoard | undefined;
  readonly state?: string | undefined;
  readonly city?: string | undefined;
}

export type SchoolSortField = 'name' | 'code' | 'city' | 'state' | 'createdAt';

const SORT_COLUMNS: Readonly<
  Record<SchoolSortField, 'name' | 'code' | 'city' | 'state' | 'created_at'>
> = {
  name: 'name',
  code: 'code',
  city: 'city',
  state: 'state',
  createdAt: 'created_at',
};

const SCHOOL_COLUMNS = [
  'schools.id',
  'schools.organization_id',
  'schools.code',
  'schools.name',
  'schools.board',
  'schools.address',
  'schools.city',
  'schools.state',
  'schools.contact_person',
  'schools.email',
  'schools.phone',
  'schools.logo_id',
  'schools.grades',
  'schools.is_active',
  'schools.created_at',
  'schools.updated_at',
] as const;

function applyFilters(organizationId: string, filters: SchoolFilters) {
  return (eb: ExpressionBuilder<Database, 'schools'>) => {
    const conditions = [eb('schools.organization_id', '=', organizationId)];
    if (filters.q) {
      const pattern = `%${escapeLikePattern(filters.q)}%`;
      conditions.push(
        eb.or([eb('schools.name', 'ilike', pattern), eb('schools.code', 'ilike', pattern)]),
      );
    }
    if (filters.status) {
      conditions.push(eb('schools.is_active', '=', filters.status === 'ACTIVE'));
    }
    if (filters.board) conditions.push(eb('schools.board', '=', filters.board));
    if (filters.state) conditions.push(eb('schools.state', '=', filters.state));
    if (filters.city) {
      conditions.push(eb(eb.fn('lower', ['schools.city']), '=', filters.city.toLowerCase()));
    }
    return eb.and(conditions);
  };
}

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

  /** Id, name, code and status of some schools of the organization. */
  refs(organizationId: string, ids: readonly string[]) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db
      .selectFrom('schools')
      .select(['id', 'name', 'code', 'is_active'])
      .where('organization_id', '=', organizationId)
      .where('id', 'in', ids)
      .execute();
  }

  // --- management -----------------------------------------------------------------------------

  search(
    organizationId: string,
    filters: SchoolFilters,
    sort: readonly { field: SchoolSortField; direction: 'asc' | 'desc' }[],
    page: { limit: number; offset: number },
  ) {
    let query = this.db
      .selectFrom('schools')
      .select(SCHOOL_COLUMNS)
      .where(applyFilters(organizationId, filters));
    for (const { field, direction } of sort) {
      query = query.orderBy(`schools.${SORT_COLUMNS[field]}`, (ob) =>
        direction === 'asc' ? ob.asc().nullsLast() : ob.desc().nullsLast(),
      );
    }
    return query.orderBy('schools.id').limit(page.limit).offset(page.offset).execute();
  }

  async count(organizationId: string, filters: SchoolFilters): Promise<number> {
    const row = await this.db
      .selectFrom('schools')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where(applyFilters(organizationId, filters))
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  findById(organizationId: string, id: string, options: { lock?: boolean } = {}) {
    let query = this.db
      .selectFrom('schools')
      .select(SCHOOL_COLUMNS)
      .where('schools.organization_id', '=', organizationId)
      .where('schools.id', '=', id);
    if (options.lock) query = query.forUpdate();
    return query.executeTakeFirst();
  }

  findByRequestId(organizationId: string, requestId: string) {
    return this.db
      .selectFrom('schools')
      .select(SCHOOL_COLUMNS)
      .where('schools.organization_id', '=', organizationId)
      .where('schools.onboarding_request_id', '=', requestId)
      .executeTakeFirst();
  }

  async codeExists(organizationId: string, code: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('schools')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where('code', '=', code)
      .executeTakeFirst();
    return row !== undefined;
  }

  async nameExists(organizationId: string, name: string, exceptId?: string): Promise<boolean> {
    let query = this.db
      .selectFrom('schools')
      .select('id')
      .where('organization_id', '=', organizationId)
      .where(sql<string>`lower(name)`, '=', name.toLowerCase());
    if (exceptId) query = query.where('id', '<>', exceptId);
    return (await query.executeTakeFirst()) !== undefined;
  }

  async insert(row: NewSchoolRow): Promise<string> {
    const created = await this.db
      .insertInto('schools')
      .values(row)
      .returning('id')
      .executeTakeFirstOrThrow();
    return created.id;
  }

  async update(organizationId: string, id: string, values: SchoolUpdate) {
    await this.db
      .updateTable('schools')
      .set(values)
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .execute();
  }

  // --- logos ----------------------------------------------------------------------------------

  insertLogo(row: {
    organization_id: string;
    storage_key: string;
    content_type: 'image/png' | 'image/jpeg' | 'image/webp';
    size_bytes: number;
    sha256: string;
    uploaded_by: string | null;
  }) {
    return this.db
      .insertInto('school_logos')
      .values(row)
      .returning(['id', 'content_type', 'size_bytes', 'created_at'])
      .executeTakeFirstOrThrow();
  }

  findLogos(organizationId: string, ids: readonly string[]) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db
      .selectFrom('school_logos')
      .select(['id', 'storage_key', 'content_type', 'size_bytes'])
      .where('organization_id', '=', organizationId)
      .where('id', 'in', ids)
      .execute();
  }

  findLogo(organizationId: string, id: string) {
    return this.db
      .selectFrom('school_logos')
      .select(['id', 'storage_key', 'content_type', 'size_bytes'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }
}

export type SchoolRecord = NonNullable<Awaited<ReturnType<SchoolsRepository['findById']>>>;
