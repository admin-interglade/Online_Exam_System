import { type ExpressionBuilder, sql } from 'kysely';

import { ROLES } from '../../common/constants/roles.js';
import type { Database } from '../../database/schema.js';
import type { DbExecutor } from '../../database/transaction.js';

import type { AccountStatus } from './registration.rules.js';
import type { SchoolAdminStatus } from './school-admins.schemas.js';

export interface SchoolAdminFilters {
  readonly q?: string | undefined;
  readonly schoolId?: string | undefined;
  readonly status?: SchoolAdminStatus | undefined;
}

export type SchoolAdminSortField = 'name' | 'email' | 'updatedAt' | 'createdAt';

const SORT_COLUMNS = {
  name: 'users.display_name',
  email: 'users.email',
  updatedAt: 'users.updated_at',
  createdAt: 'users.created_at',
} as const;

/** Statuses shown as DEACTIVATED (management writes DISABLED; SUSPENDED is treated alike). */
export const DEACTIVATED_STATUSES: readonly AccountStatus[] = ['DISABLED', 'SUSPENDED'];

const ACCOUNT_COLUMNS = [
  'users.id',
  'users.organization_id',
  'users.school_id',
  'users.display_name',
  'users.email',
  'users.mobile',
  'users.username',
  'users.status',
  'users.created_at',
  'users.updated_at',
  'users.last_login_at',
  'account_invitations.status as invitation_status',
  'account_invitations.expires_at as invitation_expires_at',
  'account_invitations.send_count as invitation_send_count',
  'account_invitations.last_sent_at as invitation_last_sent_at',
  'account_invitations.last_failure_at as invitation_last_failure_at',
  'account_invitations.accepted_at as invitation_accepted_at',
] as const;

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (character) => `\\${character}`);

function applyFilters(organizationId: string, filters: SchoolAdminFilters) {
  return (eb: ExpressionBuilder<Database, 'users' | 'user_roles' | 'account_invitations'>) => {
    const conditions = [
      eb('users.organization_id', '=', organizationId),
      eb('user_roles.role_code', '=', ROLES.SCHOOL_ADMIN),
    ];
    if (filters.q) {
      const pattern = `%${escapeLike(filters.q)}%`;
      conditions.push(
        eb.or([eb('users.display_name', 'ilike', pattern), eb('users.email', 'ilike', pattern)]),
      );
    }
    if (filters.schoolId) conditions.push(eb('users.school_id', '=', filters.schoolId));
    if (filters.status === 'ACTIVE') conditions.push(eb('users.status', '=', 'ACTIVE'));
    if (filters.status === 'DEACTIVATED') {
      conditions.push(eb('users.status', 'in', DEACTIVATED_STATUSES));
    }
    return eb.and(conditions);
  };
}

/** Data access for School Admin accounts across the organization. No business rules here. */
export class SchoolAdminAccountsRepository {
  constructor(private readonly db: DbExecutor) {}

  private base() {
    return this.db
      .selectFrom('users')
      .innerJoin('user_roles', 'user_roles.user_id', 'users.id')
      .leftJoin('account_invitations', 'account_invitations.user_id', 'users.id');
  }

  search(
    organizationId: string,
    filters: SchoolAdminFilters,
    sort: readonly { field: SchoolAdminSortField; direction: 'asc' | 'desc' }[],
    page: { limit: number; offset: number },
  ) {
    let query = this.base().select(ACCOUNT_COLUMNS).where(applyFilters(organizationId, filters));
    for (const { field, direction } of sort) {
      query = query.orderBy(SORT_COLUMNS[field], (ob) =>
        direction === 'asc' ? ob.asc().nullsLast() : ob.desc().nullsLast(),
      );
    }
    return query.orderBy('users.id').limit(page.limit).offset(page.offset).execute();
  }

  async count(organizationId: string, filters: SchoolAdminFilters): Promise<number> {
    const row = await this.base()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where(applyFilters(organizationId, filters))
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  /** One School Admin of the organization; `lock` holds the user row until the transaction ends. */
  find(organizationId: string, id: string, options: { lock?: boolean } = {}) {
    let query = this.base()
      .select(ACCOUNT_COLUMNS)
      .where(applyFilters(organizationId, {}))
      .where('users.id', '=', id);
    if (options.lock) query = query.forUpdate('users');
    return query.executeTakeFirst();
  }

  async update(
    id: string,
    values: Partial<{
      display_name: string;
      email: string;
      mobile: string;
      username: string | null;
      school_id: string;
      status: AccountStatus;
    }>,
  ): Promise<void> {
    await this.db.updateTable('users').set(values).where('id', '=', id).execute();
  }

  /** True when another account already uses the value. */
  async identifierTaken(
    column: 'email' | 'mobile' | 'username',
    value: string,
    exceptUserId: string,
  ): Promise<boolean> {
    const row = await this.db
      .selectFrom('users')
      .select('id')
      .where(sql.ref(column), '=', value)
      .where('id', '<>', exceptUserId)
      .executeTakeFirst();
    return row !== undefined;
  }
}

export type SchoolAdminAccountRow = NonNullable<
  Awaited<ReturnType<SchoolAdminAccountsRepository['find']>>
>;
