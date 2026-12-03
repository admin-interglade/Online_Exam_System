import type { Insertable, Selectable } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type {
  OtpDeliveryStatus,
  PasswordResetInvalidatedReason,
  PasswordResetMethod,
  PasswordResetRequestsTable,
} from './auth.tables.js';

export type ResetRequestRow = Selectable<PasswordResetRequestsTable>;

const ACCOUNT_COLUMNS = [
  'id',
  'organization_id',
  'school_id',
  'email',
  'mobile',
  'username',
  'status',
  'email_verified',
  'mobile_verified',
] as const;

/** Data access for password recovery and change. No business rules here. */
export class PasswordResetRepository {
  constructor(private readonly db: DbExecutor) {}

  /** The account behind a normalized email address or mobile number. */
  findAccountByContact(method: PasswordResetMethod, value: string) {
    return this.db
      .selectFrom('users')
      .select(ACCOUNT_COLUMNS)
      .where(method === 'email' ? 'email' : 'mobile', '=', value)
      .executeTakeFirst();
  }

  /** The account plus its password hash, locked until the transaction ends. */
  lockAccount(userId: string) {
    return this.db
      .selectFrom('users')
      .select(ACCOUNT_COLUMNS)
      .select('password_hash')
      .where('id', '=', userId)
      .forUpdate()
      .executeTakeFirst();
  }

  /** Requests created since `since` (window limit) and the newest one's time (cooldown). */
  async recentRequests(userId: string, since: Date) {
    const row = await this.db
      .selectFrom('password_reset_requests')
      .select((eb) => [eb.fn.countAll<string>().as('count'), eb.fn.max('created_at').as('latest')])
      .where('user_id', '=', userId)
      .where('created_at', '>=', since)
      .executeTakeFirstOrThrow();
    return { count: Number(row.count), latest: row.latest as Date | null };
  }

  /** Closes the user's open request(s) so their link or code stops working. */
  async invalidateOpen(
    userId: string,
    reason: PasswordResetInvalidatedReason,
    at: Date,
  ): Promise<void> {
    await this.db
      .updateTable('password_reset_requests')
      .set({ invalidated_at: at, invalidated_reason: reason })
      .where('user_id', '=', userId)
      .where('consumed_at', 'is', null)
      .where('invalidated_at', 'is', null)
      .execute();
  }

  async insert(values: Insertable<PasswordResetRequestsTable>): Promise<void> {
    await this.db.insertInto('password_reset_requests').values(values).execute();
  }

  async recordDelivery(id: string, status: OtpDeliveryStatus, at: Date): Promise<void> {
    await this.db
      .updateTable('password_reset_requests')
      .set({
        delivery_status: status,
        // A link or code that never arrived must not stay usable.
        ...(status === 'FAILED'
          ? { invalidated_at: at, invalidated_reason: 'DELIVERY_FAILED' }
          : {}),
      })
      .where('id', '=', id)
      .where('consumed_at', 'is', null)
      .execute();
  }

  /** An emailed link by its token hash, locked until the transaction ends. */
  lockByTokenHash(secretHash: string) {
    return this.db
      .selectFrom('password_reset_requests')
      .selectAll()
      .where('method', '=', 'email')
      .where('secret_hash', '=', secretHash)
      .forUpdate()
      .executeTakeFirst();
  }

  /** The user's open SMS-code request, locked until the transaction ends. */
  lockOpenMobileRequest(userId: string) {
    return this.db
      .selectFrom('password_reset_requests')
      .selectAll()
      .where('user_id', '=', userId)
      .where('method', '=', 'mobile')
      .where('consumed_at', 'is', null)
      .where('invalidated_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();
  }

  /** Counts one wrong code; voids the request when that was the last allowed attempt. */
  async recordWrongCode(id: string, attemptCount: number, maxAttempts: number, at: Date) {
    const exhausted = attemptCount >= maxAttempts;
    await this.db
      .updateTable('password_reset_requests')
      .set({
        attempt_count: attemptCount,
        ...(exhausted ? { invalidated_at: at, invalidated_reason: 'ATTEMPTS_EXCEEDED' } : {}),
      })
      .where('id', '=', id)
      .execute();
  }

  async consume(id: string, at: Date): Promise<void> {
    await this.db
      .updateTable('password_reset_requests')
      .set({ consumed_at: at })
      .where('id', '=', id)
      .where('consumed_at', 'is', null)
      .execute();
  }

  /** Stores the new hash. Proving control of the account also ends a login lockout. */
  async setPassword(userId: string, passwordHash: string): Promise<void> {
    await this.db
      .updateTable('users')
      .set({
        password_hash: passwordHash,
        failed_login_count: 0,
        last_failed_login_at: null,
        locked_until: null,
      })
      .where('id', '=', userId)
      .execute();
  }
}
