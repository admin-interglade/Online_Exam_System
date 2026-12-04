import { type ExpressionBuilder, sql } from 'kysely';

import { ROLES } from '../../common/constants/roles.js';
import type { Database } from '../../database/schema.js';
import type { DbExecutor } from '../../database/transaction.js';

import {
  ADMIN_ROLES,
  type AdminRole,
  type AdminSortField,
  type AdminStatus,
  INACTIVE_ACCOUNT_STATUSES,
  organizationAdminsLockKey,
} from './admin-accounts.rules.js';
import type { AccountStatus } from './registration.rules.js';

export interface AdminFilters {
  readonly q?: string | undefined;
  readonly role?: AdminRole | undefined;
  readonly status?: AdminStatus | undefined;
}

const SORT_COLUMNS: Readonly<Record<AdminSortField, string>> = {
  name: 'users.display_name',
  email: 'users.email',
  role: 'user_roles.role_code',
  createdAt: 'users.created_at',
  updatedAt: 'users.updated_at',
};

const ACCOUNT_COLUMNS = [
  'users.id',
  'users.organization_id',
  'users.display_name',
  'users.email',
  'users.mobile',
  'users.status',
  'users.created_at',
  'users.updated_at',
  'users.last_login_at',
  'user_roles.role_code',
  'account_invitations.status as invitation_status',
  'account_invitations.expires_at as invitation_expires_at',
  'account_invitations.send_count as invitation_send_count',
  'account_invitations.last_sent_at as invitation_last_sent_at',
  'account_invitations.last_failure_at as invitation_last_failure_at',
  'account_invitations.accepted_at as invitation_accepted_at',
] as const;

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (character) => `\\${character}`);

type Builder = ExpressionBuilder<Database, 'users' | 'user_roles' | 'account_invitations'>;

/** An Organization Admin who can sign in: active, and no unaccepted invitation. */
function canSignIn(eb: Builder) {
  return eb.and([
    eb('users.status', '=', 'ACTIVE'),
    eb.or([
      eb('account_invitations.status', 'is', null),
      eb('account_invitations.status', '=', 'ACCEPTED'),
    ]),
  ]);
}

function applyFilters(organizationId: string, filters: AdminFilters) {
  return (eb: Builder) => {
    const conditions = [
      eb('users.organization_id', '=', organizationId),
      eb('user_roles.role_code', 'in', filters.role ? [filters.role] : [...ADMIN_ROLES]),
    ];
    if (filters.q) {
      const pattern = `%${escapeLike(filters.q)}%`;
      conditions.push(
        eb.or([eb('users.display_name', 'ilike', pattern), eb('users.email', 'ilike', pattern)]),
      );
    }
    if (filters.status === 'INACTIVE') {
      conditions.push(eb('users.status', 'in', INACTIVE_ACCOUNT_STATUSES));
    } else if (filters.status === 'ACTIVE') {
      conditions.push(canSignIn(eb));
    } else if (filters.status === 'INVITATION_PENDING') {
      conditions.push(eb('users.status', '=', 'ACTIVE'));
      conditions.push(eb('account_invitations.status', '<>', 'ACCEPTED'));
    }
    return eb.and(conditions);
  };
}

/**
 * Data access for Portal Admin and Organization Admin accounts of an organization (ADR 0017).
 * An account appears once per admin role it holds; managed accounts hold exactly one.
 */
export class AdminAccountsRepository {
  constructor(private readonly db: DbExecutor) {}

  private base() {
    return this.db
      .selectFrom('users')
      .innerJoin('user_roles', 'user_roles.user_id', 'users.id')
      .leftJoin('account_invitations', 'account_invitations.user_id', 'users.id');
  }

  search(
    organizationId: string,
    filters: AdminFilters,
    sort: readonly { field: AdminSortField; direction: 'asc' | 'desc' }[],
    page: { limit: number; offset: number },
  ) {
    let query = this.base().select(ACCOUNT_COLUMNS).where(applyFilters(organizationId, filters));
    for (const { field, direction } of sort) {
      query = query.orderBy(sql.ref(SORT_COLUMNS[field]), (ob) =>
        direction === 'asc' ? ob.asc().nullsLast() : ob.desc().nullsLast(),
      );
    }
    return query.orderBy('users.id').limit(page.limit).offset(page.offset).execute();
  }

  async count(organizationId: string, filters: AdminFilters): Promise<number> {
    const row = await this.base()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where(applyFilters(organizationId, filters))
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  /** One central admin of the organization; `lock` holds the user row until the end. */
  find(organizationId: string, id: string, options: { lock?: boolean } = {}) {
    let query = this.base()
      .select(ACCOUNT_COLUMNS)
      .where(applyFilters(organizationId, {}))
      .where('users.id', '=', id);
    if (options.lock) query = query.forUpdate('users');
    return query.executeTakeFirst();
  }

  /** Ids of the Organization Admins of the organization who can sign in. */
  async signInOrganizationAdminIds(organizationId: string): Promise<string[]> {
    const rows = await this.base()
      .select('users.id')
      .where('users.organization_id', '=', organizationId)
      .where('user_roles.role_code', '=', ROLES.ORGANIZATION_ADMIN)
      .where(canSignIn)
      .execute();
    return rows.map((row) => row.id);
  }

  /**
   * Serializes every change that could remove an Organization Admin of this organization, until
   * the transaction ends. Two admins deactivating each other at once are handled one after the
   * other, so the second sees the first's result and is refused if it would leave none.
   */
  async lockOrganizationAdmins(organizationId: string): Promise<void> {
    await sql`select pg_advisory_xact_lock(hashtext(${organizationAdminsLockKey(organizationId)}))`.execute(
      this.db,
    );
  }

  async insertAdmin(values: {
    organizationId: string;
    role: AdminRole;
    name: string;
    email: string;
    mobile: string;
    passwordHash: string;
  }): Promise<string> {
    const user = await this.db
      .insertInto('users')
      .values({
        organization_id: values.organizationId,
        school_id: null,
        username: null,
        display_name: values.name,
        email: values.email,
        mobile: values.mobile,
        password_hash: values.passwordHash,
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: values.role })
      .execute();
    return user.id;
  }

  async update(
    id: string,
    values: Partial<{ display_name: string; email: string; mobile: string; status: AccountStatus }>,
  ): Promise<void> {
    await this.db.updateTable('users').set(values).where('id', '=', id).execute();
  }

  /** Replaces the account's admin role (other roles, if any, are untouched). */
  async setRole(id: string, from: AdminRole, to: AdminRole): Promise<void> {
    await this.db
      .updateTable('user_roles')
      .set({ role_code: to })
      .where('user_id', '=', id)
      .where('role_code', '=', from)
      .execute();
    // `updated_at` tells the list that something changed.
    await this.db
      .updateTable('users')
      .set({ updated_at: sql`now()` })
      .where('id', '=', id)
      .execute();
  }

  /** True when another account already uses the value. */
  async identifierTaken(
    column: 'email' | 'mobile',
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

export type AdminAccountRow = NonNullable<Awaited<ReturnType<AdminAccountsRepository['find']>>>;
