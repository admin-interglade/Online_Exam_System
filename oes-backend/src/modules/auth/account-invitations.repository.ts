import { ROLES } from '../../common/constants/roles.js';
import { generateOpaqueToken, hashToken } from '../../common/security/tokens.js';
import type { DbExecutor } from '../../database/transaction.js';

import type { InvitationStoredStatus } from './auth.tables.js';

/** Data access for provisioned admin accounts and their invitations. No business rules here. */
export class AccountInvitationsRepository {
  constructor(private readonly db: DbExecutor) {}

  /** The account using any of these identifiers, with its roles. */
  async findAccountByIdentifiers(values: {
    email: string;
    mobile: string;
    username: string | null;
  }) {
    const account = await this.db
      .selectFrom('users')
      .select(['id', 'organization_id', 'school_id', 'email', 'mobile', 'username'])
      .where((eb) =>
        eb.or([
          eb('email', '=', values.email),
          eb('mobile', '=', values.mobile),
          ...(values.username ? [eb('username', '=', values.username)] : []),
        ]),
      )
      .executeTakeFirst();
    if (!account) return undefined;
    const roles = await this.db
      .selectFrom('user_roles')
      .select('role_code')
      .where('user_id', '=', account.id)
      .execute();
    return { ...account, roles: roles.map((row) => row.role_code) };
  }

  async insertSchoolAdmin(values: {
    organizationId: string;
    schoolId: string;
    name: string;
    email: string;
    mobile: string;
    username: string | null;
    passwordHash: string;
  }): Promise<string> {
    const user = await this.db
      .insertInto('users')
      .values({
        organization_id: values.organizationId,
        school_id: values.schoolId,
        username: values.username,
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
      .values({ user_id: user.id, role_code: ROLES.SCHOOL_ADMIN })
      .execute();
    return user.id;
  }

  async insertInvitation(values: {
    userId: string;
    organizationId: string;
    /** Null for organization-level admins (Portal and Organization Admins, ADR 0017). */
    schoolId: string | null;
    tokenHash: string;
    expiresAt: Date;
    invitedBy: string;
  }) {
    await this.db
      .insertInto('account_invitations')
      .values({
        user_id: values.userId,
        organization_id: values.organizationId,
        school_id: values.schoolId,
        token_hash: values.tokenHash,
        expires_at: values.expiresAt,
        invited_by: values.invitedBy,
      })
      .execute();
  }

  /** School Admins of one school with their invitation, oldest first. */
  listSchoolAdmins(organizationId: string, schoolId: string) {
    return this.db
      .selectFrom('users')
      .innerJoin('user_roles', 'user_roles.user_id', 'users.id')
      .leftJoin('account_invitations', 'account_invitations.user_id', 'users.id')
      .select([
        'users.id',
        'users.display_name',
        'users.email',
        'users.mobile',
        'users.username',
        'users.status',
        'users.created_at',
        'users.last_login_at',
        'account_invitations.status as invitation_status',
        'account_invitations.expires_at as invitation_expires_at',
        'account_invitations.send_count as invitation_send_count',
        'account_invitations.last_sent_at as invitation_last_sent_at',
        'account_invitations.last_failure_at as invitation_last_failure_at',
        'account_invitations.accepted_at as invitation_accepted_at',
      ])
      .where('users.organization_id', '=', organizationId)
      .where('users.school_id', '=', schoolId)
      .where('user_roles.role_code', '=', ROLES.SCHOOL_ADMIN)
      .orderBy('users.created_at')
      .orderBy('users.id')
      .execute();
  }

  /** The invitation of a School Admin of this school, locked for the rest of the transaction. */
  lockInvitationForSchoolAdmin(organizationId: string, schoolId: string, userId: string) {
    return this.db
      .selectFrom('account_invitations')
      .innerJoin('users', 'users.id', 'account_invitations.user_id')
      .innerJoin('user_roles', 'user_roles.user_id', 'users.id')
      .select([
        'account_invitations.id',
        'account_invitations.status',
        'account_invitations.last_sent_at',
        'users.id as user_id',
        'users.email',
        'users.display_name',
        'users.status as account_status',
      ])
      .where('account_invitations.organization_id', '=', organizationId)
      .where('account_invitations.school_id', '=', schoolId)
      .where('account_invitations.user_id', '=', userId)
      .where('users.school_id', '=', schoolId)
      .where('user_roles.role_code', '=', ROLES.SCHOOL_ADMIN)
      .forUpdate('account_invitations')
      .executeTakeFirst();
  }

  /**
   * The invitation of an organization-level admin (no school), locked for the rest of the
   * transaction (ADR 0017).
   */
  lockInvitationForUser(organizationId: string, userId: string) {
    return this.db
      .selectFrom('account_invitations')
      .innerJoin('users', 'users.id', 'account_invitations.user_id')
      .select([
        'account_invitations.id',
        'account_invitations.status',
        'account_invitations.last_sent_at',
        'users.id as user_id',
        'users.email',
        'users.display_name',
        'users.status as account_status',
      ])
      .where('account_invitations.organization_id', '=', organizationId)
      .where('account_invitations.user_id', '=', userId)
      .where('account_invitations.school_id', 'is', null)
      .forUpdate('account_invitations')
      .executeTakeFirst();
  }

  async rotateToken(id: string, values: { tokenHash: string; expiresAt: Date }) {
    await this.db
      .updateTable('account_invitations')
      .set({ token_hash: values.tokenHash, expires_at: values.expiresAt, status: 'PENDING' })
      .where('id', '=', id)
      .where('status', '<>', 'ACCEPTED')
      .execute();
  }

  /**
   * Makes an unaccepted invitation's emailed link stop working (e.g. the email address changed):
   * the stored hash is replaced by one nobody holds, and the status goes back to PENDING until it
   * is sent again.
   */
  async voidPendingToken(userId: string): Promise<void> {
    await this.db
      .updateTable('account_invitations')
      .set({ token_hash: hashToken(generateOpaqueToken(32)), status: 'PENDING' })
      .where('user_id', '=', userId)
      .where('status', '<>', 'ACCEPTED')
      .execute();
  }

  /** Keeps the invitation with the account when it moves to another school. */
  async moveSchool(userId: string, schoolId: string): Promise<void> {
    await this.db
      .updateTable('account_invitations')
      .set({ school_id: schoolId })
      .where('user_id', '=', userId)
      .execute();
  }

  /** Records a delivery attempt. Never downgrades an accepted invitation. */
  async recordDelivery(
    userId: string,
    status: Extract<InvitationStoredStatus, 'SENT' | 'FAILED'>,
    at: Date,
  ) {
    await this.db
      .updateTable('account_invitations')
      .set((eb) => ({
        status,
        send_count: eb('send_count', '+', 1),
        ...(status === 'SENT' ? { last_sent_at: at } : { last_failure_at: at }),
      }))
      .where('user_id', '=', userId)
      .where('status', '<>', 'ACCEPTED')
      .execute();
  }

  /** The invitation behind a token, with its account, locked for the transaction. */
  lockByTokenHash(tokenHash: string) {
    return this.db
      .selectFrom('account_invitations')
      .innerJoin('users', 'users.id', 'account_invitations.user_id')
      .select([
        'account_invitations.id',
        'account_invitations.status',
        'account_invitations.expires_at',
        'account_invitations.school_id',
        'users.id as user_id',
        'users.organization_id',
        'users.email',
        'users.mobile',
        'users.username',
        'users.status as account_status',
      ])
      .where('account_invitations.token_hash', '=', tokenHash)
      .forUpdate('account_invitations')
      .executeTakeFirst();
  }

  async accept(invitationId: string, userId: string, passwordHash: string, at: Date) {
    await this.db
      .updateTable('users')
      .set({
        password_hash: passwordHash,
        email_verified: true,
        failed_login_count: 0,
        locked_until: null,
      })
      .where('id', '=', userId)
      .execute();
    await this.db
      .updateTable('account_invitations')
      .set({ status: 'ACCEPTED', accepted_at: at })
      .where('id', '=', invitationId)
      .execute();
  }

  /** User ids of the School Admins of a school (for revoking their sessions). */
  async schoolAdminIds(organizationId: string, schoolId: string): Promise<string[]> {
    const rows = await this.db
      .selectFrom('users')
      .innerJoin('user_roles', 'user_roles.user_id', 'users.id')
      .select('users.id')
      .where('users.organization_id', '=', organizationId)
      .where('users.school_id', '=', schoolId)
      .where('user_roles.role_code', '=', ROLES.SCHOOL_ADMIN)
      .execute();
    return rows.map((row) => row.id);
  }
}
