import type { Insertable } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { LoginEventsTable } from './auth.tables.js';
import type { LoginIdentifier } from './login-identifier.js';

const ACCOUNT_COLUMNS = [
  'users.id',
  'users.organization_id',
  'users.school_id',
  'users.username',
  'users.display_name',
  'users.status',
  'users.email_verified',
  'users.mobile_verified',
] as const;

/** Data access for login, sessions and role assignments. No business rules here. */
export class AccessRepository {
  constructor(private readonly db: DbExecutor) {}

  /**
   * The account behind an identifier, locked until the transaction ends. The row lock makes
   * concurrent logins for one account run one after another, so they cannot slip past the
   * failed-attempt count.
   */
  lockAccountByIdentifier(identifier: LoginIdentifier) {
    const column =
      identifier.type === 'email' ? 'email' : identifier.type === 'mobile' ? 'mobile' : 'username';
    return this.db
      .selectFrom('users')
      .select(ACCOUNT_COLUMNS)
      .select([
        'users.password_hash',
        'users.failed_login_count',
        'users.last_failed_login_at',
        'users.locked_until',
      ])
      .where(`users.${column}`, '=', identifier.value)
      .forUpdate()
      .executeTakeFirst();
  }

  /** The account, its display name, and its role and permission codes, straight from the database. */
  async loadAccess(userId: string) {
    const account = await this.db
      .selectFrom('users')
      .leftJoin('student_profiles', 'student_profiles.user_id', 'users.id')
      .select(ACCOUNT_COLUMNS)
      .select('student_profiles.full_name')
      .where('users.id', '=', userId)
      .executeTakeFirst();
    if (!account) return undefined;

    const [roles, permissions] = await Promise.all([
      this.db.selectFrom('user_roles').select('role_code').where('user_id', '=', userId).execute(),
      this.db
        .selectFrom('user_roles')
        .innerJoin('role_permissions', 'role_permissions.role_code', 'user_roles.role_code')
        .select('role_permissions.permission_code')
        .distinct()
        .where('user_roles.user_id', '=', userId)
        .orderBy('role_permissions.permission_code')
        .execute(),
    ]);
    return {
      account,
      roleCodes: roles.map((row) => row.role_code),
      permissions: permissions.map((row) => row.permission_code),
    };
  }

  async recordFailure(
    userId: string,
    values: { count: number; at: Date; lockedUntil: Date | null },
  ): Promise<void> {
    await this.db
      .updateTable('users')
      .set({
        failed_login_count: values.count,
        last_failed_login_at: values.at,
        locked_until: values.lockedUntil,
      })
      .where('id', '=', userId)
      .execute();
  }

  async recordSuccess(userId: string, at: Date): Promise<void> {
    await this.db
      .updateTable('users')
      .set({ failed_login_count: 0, locked_until: null, last_login_at: at })
      .where('id', '=', userId)
      .execute();
  }

  /** A correct password ends the failure streak even when sign-in is refused for another reason. */
  async clearFailures(userId: string): Promise<void> {
    await this.db
      .updateTable('users')
      .set({ failed_login_count: 0, locked_until: null })
      .where('id', '=', userId)
      .execute();
  }

  async recordLoginEvent(values: Insertable<LoginEventsTable>): Promise<void> {
    await this.db.insertInto('login_events').values(values).execute();
  }
}
