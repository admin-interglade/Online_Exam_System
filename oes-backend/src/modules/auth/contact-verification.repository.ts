import type { DbExecutor } from '../../database/transaction.js';

import type {
  ContactType,
  OtpAttemptResult,
  OtpDeliveryStatus,
  OtpVerificationRow,
  OtpVerificationsTable,
} from './auth.tables.js';

const CHALLENGE_COLUMNS = [
  'id',
  'user_id',
  'type',
  'otp_hash',
  'expires_at',
  'attempt_count',
  'resend_count',
  'last_sent_at',
  'delivery_status',
  'verified_at',
] as const;

/** A challenge as the service sees it (timestamps for bookkeeping are left out). */
export type ChallengeRow = Pick<OtpVerificationRow, (typeof CHALLENGE_COLUMNS)[number]>;

/** Data access for contact verification. No business rules here. */
export class ContactVerificationRepository {
  constructor(private readonly db: DbExecutor) {}

  findStudent(userId: string) {
    return this.db
      .selectFrom('users')
      .select(['id', 'organization_id', 'school_id', 'email', 'mobile'])
      .select((eb) =>
        eb
          .exists(
            eb
              .selectFrom('user_roles')
              .select('user_roles.user_id')
              .whereRef('user_roles.user_id', '=', 'users.id')
              .where('user_roles.role_code', '=', 'STUDENT'),
          )
          .as('is_student'),
      )
      .select(['email_verified', 'mobile_verified'])
      .where('id', '=', userId)
      .executeTakeFirst();
  }

  listChallenges(userId: string) {
    return this.db
      .selectFrom('otp_verifications')
      .select(CHALLENGE_COLUMNS)
      .where('user_id', '=', userId)
      .execute();
  }

  findChallenge(userId: string, type: ContactType) {
    return this.db
      .selectFrom('otp_verifications')
      .select(CHALLENGE_COLUMNS)
      .where('user_id', '=', userId)
      .where('type', '=', type)
      .executeTakeFirst();
  }

  /**
   * Locks the caller's challenge row until the transaction ends, so concurrent verify or
   * resend requests run one after another and cannot exceed limits or reuse a code.
   */
  lockChallenge(userId: string, verificationId: string) {
    return this.db
      .selectFrom('otp_verifications')
      .select(CHALLENGE_COLUMNS)
      .where('id', '=', verificationId)
      .where('user_id', '=', userId)
      .forUpdate()
      .executeTakeFirst();
  }

  /** Inserts the first challenge; returns undefined when one already exists (a lost race). */
  insertChallenge(values: {
    id: string;
    user_id: string;
    type: ContactType;
    otp_hash: string;
    expires_at: Date;
    last_sent_at: Date;
  }) {
    return this.db
      .insertInto('otp_verifications')
      .values({ ...values, delivery_status: 'PENDING' })
      .onConflict((oc) => oc.columns(['user_id', 'type']).doNothing())
      .returning(CHALLENGE_COLUMNS)
      .executeTakeFirst();
  }

  async replaceCode(
    id: string,
    values: { otp_hash: string; expires_at: Date; last_sent_at: Date; countResend: boolean },
  ): Promise<void> {
    await this.db
      .updateTable('otp_verifications')
      .set((eb) => ({
        otp_hash: values.otp_hash,
        expires_at: values.expires_at,
        last_sent_at: values.last_sent_at,
        attempt_count: 0,
        delivery_status: 'PENDING' satisfies OtpVerificationsTable['delivery_status'],
        resend_count: values.countResend ? eb('resend_count', '+', 1) : eb.ref('resend_count'),
      }))
      .where('id', '=', id)
      .execute();
  }

  /**
   * Records the outcome of one send. Matching on `last_sent_at` ignores a stale result when a
   * newer send has already replaced the code. A failed counted resend is given back.
   */
  async recordDelivery(
    id: string,
    sentAt: Date,
    status: Exclude<OtpDeliveryStatus, 'PENDING'>,
    refundResend: boolean,
  ): Promise<void> {
    await this.db
      .updateTable('otp_verifications')
      .set((eb) => ({
        delivery_status: status,
        resend_count: refundResend
          ? eb.fn('greatest', [eb('resend_count', '-', 1), eb.val(0)])
          : eb.ref('resend_count'),
      }))
      .where('id', '=', id)
      .where('last_sent_at', '=', sentAt)
      .execute();
  }

  async incrementAttempts(id: string): Promise<void> {
    await this.db
      .updateTable('otp_verifications')
      .set((eb) => ({ attempt_count: eb('attempt_count', '+', 1) }))
      .where('id', '=', id)
      .execute();
  }

  async markVerified(id: string, at: Date): Promise<void> {
    await this.db
      .updateTable('otp_verifications')
      .set((eb) => ({ verified_at: at, attempt_count: eb('attempt_count', '+', 1) }))
      .where('id', '=', id)
      .execute();
  }

  async markContactVerified(userId: string, type: ContactType): Promise<void> {
    await this.db
      .updateTable('users')
      .set(type === 'email' ? { email_verified: true } : { mobile_verified: true })
      .where('id', '=', userId)
      .execute();
  }

  async recordAttempt(values: {
    verification_id: string;
    user_id: string;
    type: ContactType;
    result: OtpAttemptResult;
    correlation_id: string | null;
  }): Promise<void> {
    await this.db.insertInto('otp_verification_attempts').values(values).execute();
  }
}
