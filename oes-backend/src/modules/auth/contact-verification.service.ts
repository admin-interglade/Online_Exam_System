import { randomUUID } from 'node:crypto';

import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { HEADERS } from '../../common/constants/headers.js';
import { AppError } from '../../common/errors/app-error.js';
import { maskEmail, maskPhone } from '../../common/security/redaction.js';
import type { AppConfig } from '../../config/index.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import { type Integrations,isProviderError } from '../../integrations/index.js';
import { sameMobile } from '../../integrations/msg91/msg91-widget-verifier.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { getCorrelationId } from '../../observability/request-context.js';

import type { ContactType, OtpAttemptResult } from './auth.tables.js';
import {
  type ChallengeRow,
  ContactVerificationRepository,
} from './contact-verification.repository.js';
import type {
  ChannelStateDto,
  VerificationStatusDto,
  VerifyOtpResultDto,
} from './contact-verification.schemas.js';
import { createOtpHasher, generateOtp, type OtpHasher } from './otp.js';
import { sendOtpNotification } from './otp-notification.js';
import { type OtpPolicy, resolveOtpPolicy } from './otp-policy.js';
import { describeChannel } from './otp-state.js';

export interface ContactVerificationDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly integrations: Pick<Integrations, 'email' | 'sms'> &
    Partial<Pick<Integrations, 'mobileWidget'>>;
  readonly tenantSettings: TenantSettingsProvider;
  readonly config: Pick<AppConfig, 'auth' | 'security'>;
  readonly logger: Logger;
  /** Injectable for tests. */
  readonly now?: () => Date;
  readonly generateOtp?: () => string;
}

type Student = NonNullable<Awaited<ReturnType<ContactVerificationRepository['findStudent']>>>;

/** Result of checkStudentContactVerification (§2.7). */
export interface ContactVerificationCheck {
  readonly complete: boolean;
  /** Required contact methods that are not verified yet. */
  readonly missing: readonly ContactType[];
}

/** How each failed attempt surfaces to the client. */
const ATTEMPT_ERRORS: Readonly<
  Record<Exclude<OtpAttemptResult, 'SUCCESS'>, ConstructorParameters<typeof AppError>[0]>
> = {
  INVALID: 'OTP_INVALID',
  EXPIRED: 'OTP_EXPIRED',
  ATTEMPTS_EXCEEDED: 'OTP_ATTEMPTS_EXCEEDED',
  ALREADY_VERIFIED: 'OTP_ALREADY_USED',
};

/**
 * Email and mobile verification by OTP (OES-34): sendOtp, resendOtp, verifyOtp, and
 * checkStudentContactVerification for login, payment and other protected workflows.
 * Every limit is enforced here, on the server, inside row-locked transactions.
 */
export class ContactVerificationService {
  private readonly hasher: OtpHasher;

  constructor(private readonly deps: ContactVerificationDeps) {
    this.hasher = createOtpHasher(deps.config.security.cookieSecret);
  }

  /** Current state of every required contact method. Safe to call on every page load. */
  async getStatus(userId: string): Promise<VerificationStatusDto> {
    const student = await this.loadStudent(userId);
    const policy = await this.policyFor(student);
    const challenges = await this.repository().listChallenges(userId);
    const now = this.now();
    const channels = policy.requiredChannels.map((type) =>
      this.channelDto(
        student,
        type,
        challenges.find((row) => row.type === type),
        policy,
        now,
      ),
    );
    const complete = channels.every((channel) => channel.status === 'VERIFIED');
    return {
      complete,
      nextStep: complete ? 'PAY_REGISTRATION_FEE' : 'VERIFY_CONTACT',
      channels,
      policy: {
        otpLength: policy.otpLength,
        ttlSeconds: policy.ttlSeconds,
        maxAttempts: policy.maxAttempts,
        maxResends: policy.maxResends,
        resendCooldownSeconds: policy.resendCooldownSeconds,
      },
    };
  }

  /**
   * sendOtp (§2.1). Issues the FIRST code for a contact method. If a challenge already exists,
   * nothing is sent (`sent: false`) and its state is returned: new codes only come from
   * resendOtp, so refreshing the page or repeating this call cannot bypass resend limits.
   */
  async sendOtp(userId: string, type: ContactType): Promise<ChannelStateDto & { sent: boolean }> {
    const student = await this.loadStudent(userId);
    const policy = await this.policyFor(student);
    if (!policy.requiredChannels.includes(type)) {
      throw AppError.validation([
        { field: 'body.type', issue: 'This contact method does not need verification.' },
      ]);
    }

    const repository = this.repository();
    const existing = await repository.findChallenge(userId, type);
    if (existing || this.isVerified(student, type)) {
      return { ...this.channelDto(student, type, existing, policy, this.now()), sent: false };
    }

    const now = this.now();
    const id = randomUUID();
    const code = this.newCode();
    const inserted = await repository.insertChallenge({
      id,
      user_id: userId,
      type,
      otp_hash: this.hasher.hash(id, type, code),
      expires_at: new Date(now.getTime() + policy.ttlSeconds * 1000),
      last_sent_at: now,
    });
    if (!inserted) {
      // A concurrent request created it first; that request sends the code.
      const winner = await repository.findChallenge(userId, type);
      return { ...this.channelDto(student, type, winner, policy, this.now()), sent: false };
    }

    await this.deliver(student, inserted, code, policy, { refundOnFailure: false });
    await this.audit('auth.otp.sent', student, inserted.id, { type });
    return { ...(await this.channelAfterSend(student, type, policy)), sent: true };
  }

  /**
   * resendOtp (§2.3). Replaces the code in place (the old one stops working), after checking
   * the cooldown and resend limit under a row lock. A new code gets a fresh attempt allowance
   * (see otp-policy.ts). Not possible once verified.
   */
  async resendOtp(userId: string, verificationId: string): Promise<ChannelStateDto> {
    const student = await this.loadStudent(userId);
    const policy = await this.policyFor(student);
    const now = this.now();
    const code = this.newCode();

    const { challenge, counted } = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ContactVerificationRepository(trx);
      const row = await repository.lockChallenge(userId, verificationId);
      if (!row) throw AppError.notFound('verification');
      if (row.verified_at) throw new AppError('OTP_ALREADY_USED');

      // After a failed delivery the student never received a code: no limit, no cooldown.
      const countResend = row.delivery_status !== 'FAILED';
      if (countResend) {
        if (row.resend_count >= policy.maxResends) throw new AppError('OTP_RESEND_LIMIT');
        const waitMs =
          row.last_sent_at.getTime() + policy.resendCooldownSeconds * 1000 - now.getTime();
        if (waitMs > 0) {
          throw new AppError('OTP_RESEND_COOLDOWN', {
            headers: { [HEADERS.RETRY_AFTER]: String(Math.ceil(waitMs / 1000)) },
          });
        }
      }
      await repository.replaceCode(row.id, {
        otp_hash: this.hasher.hash(row.id, row.type, code),
        expires_at: new Date(now.getTime() + policy.ttlSeconds * 1000),
        last_sent_at: now,
        countResend,
      });
      return { challenge: { ...row, last_sent_at: now }, counted: countResend };
    });

    await this.deliver(student, challenge, code, policy, { refundOnFailure: counted });
    await this.audit('auth.otp.resent', student, challenge.id, { type: challenge.type });
    return this.channelAfterSend(student, challenge.type, policy);
  }

  /**
   * verifyOtp (§2.2) using validateOtp (§2.6). The row lock makes check-and-update atomic, so
   * two concurrent requests cannot both use one code or exceed the attempt limit. Every
   * attempt is recorded (never the submitted code) before any error is returned.
   */
  async verifyOtp(
    userId: string,
    verificationId: string,
    otp: string,
  ): Promise<VerifyOtpResultDto> {
    const student = await this.loadStudent(userId);
    const policy = await this.policyFor(student);
    const now = this.now();

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ContactVerificationRepository(trx);
      const row = await repository.lockChallenge(userId, verificationId);
      if (!row) throw AppError.notFound('verification');

      const result = await this.validateOtp(repository, row, otp, policy, now);
      if (result === 'SUCCESS') {
        await repository.markVerified(row.id, now);
        await repository.markContactVerified(userId, row.type);
      }
      await repository.recordAttempt({
        verification_id: row.id,
        user_id: userId,
        type: row.type,
        result,
        correlation_id: getCorrelationId() ?? null,
      });
      return { result, type: row.type };
    });

    await this.audit(
      'auth.otp.verified',
      student,
      verificationId,
      {
        type: outcome.type,
        result: outcome.result,
      },
      outcome.result === 'SUCCESS' ? 'success' : 'failure',
    );

    if (outcome.result !== 'SUCCESS') throw new AppError(ATTEMPT_ERRORS[outcome.result]);

    const { complete } = await this.checkStudentContactVerification(userId);
    return {
      type: outcome.type,
      status: 'VERIFIED',
      complete,
      nextStep: complete ? 'PAY_REGISTRATION_FEE' : 'VERIFY_CONTACT',
    };
  }

  /**
   * Mobile verification through the MSG91 OTP widget. The widget sends and checks the SMS code
   * with MSG91; this checks the widget's access token with MSG91 and accepts it only when the
   * number MSG91 verified is the number on this student's account. A number sent by the
   * browser is never trusted.
   */
  async verifyMobileWithWidget(userId: string, accessToken: string): Promise<VerifyOtpResultDto> {
    const verifier = this.deps.integrations.mobileWidget;
    if (!verifier) throw new AppError('SERVICE_UNAVAILABLE');
    const student = await this.loadStudent(userId);
    const policy = await this.policyFor(student);
    if (!policy.requiredChannels.includes('mobile')) {
      throw AppError.validation([
        { field: 'body.accessToken', issue: 'This contact method does not need verification.' },
      ]);
    }

    if (!this.isVerified(student, 'mobile')) {
      let verifiedDigits: string;
      try {
        ({ mobileDigits: verifiedDigits } = await verifier.verifyAccessToken(accessToken));
      } catch (error: unknown) {
        if (isProviderError(error) && error.kind === 'unauthorized') {
          await this.widgetAudit(student, 'TOKEN_REJECTED');
          throw new AppError('OTP_INVALID');
        }
        throw error;
      }
      if (!sameMobile(verifiedDigits, student.mobile)) {
        await this.widgetAudit(student, 'MOBILE_MISMATCH');
        throw AppError.validation([
          {
            field: 'body.accessToken',
            issue: 'The verified number is not the mobile number on your account.',
          },
        ]);
      }
      await this.repository().markContactVerified(userId, 'mobile');
      await this.widgetAudit(student, 'SUCCESS');
    }

    const { complete } = await this.checkStudentContactVerification(userId);
    return {
      type: 'mobile',
      status: 'VERIFIED',
      complete,
      nextStep: complete ? 'PAY_REGISTRATION_FEE' : 'VERIFY_CONTACT',
    };
  }

  /**
   * The number the MSG91 widget should send the code to: the student's own registered mobile,
   * so the student does not retype it. Only while the mobile still needs verification.
   */
  async mobileWidgetTarget(userId: string): Promise<{ identifier: string }> {
    if (!this.deps.integrations.mobileWidget) throw new AppError('SERVICE_UNAVAILABLE');
    const student = await this.loadStudent(userId);
    if (this.isVerified(student, 'mobile')) throw new AppError('OTP_ALREADY_USED');
    const digits = student.mobile.replace(/\D/g, '');
    return { identifier: digits.length === 10 ? `91${digits}` : digits };
  }

  private widgetAudit(student: Student, result: 'SUCCESS' | 'TOKEN_REJECTED' | 'MOBILE_MISMATCH') {
    return this.deps.audit.record({
      action: 'auth.otp.verified',
      outcome: result === 'SUCCESS' ? 'success' : 'failure',
      actor: { type: 'user', id: student.id },
      tenant: { organizationId: student.organization_id, schoolId: student.school_id },
      resource: { type: 'user', id: student.id },
      metadata: { type: 'mobile', via: 'msg91-widget', result },
    });
  }

  /**
   * checkStudentContactVerification (§2.7): the single place that decides whether a student
   * has verified every required contact method. Login, payment initiation and other protected
   * workflows call this (or `assertContactVerified`) instead of re-implementing the rule.
   */
  async checkStudentContactVerification(userId: string): Promise<ContactVerificationCheck> {
    const student = await this.repository().findStudent(userId);
    if (!student) return { complete: false, missing: ['email', 'mobile'] };
    const policy = await this.policyFor(student);
    const missing = policy.requiredChannels.filter((type) => !this.isVerified(student, type));
    return { complete: missing.length === 0, missing };
  }

  /** Throws 403 CONTACT_VERIFICATION_REQUIRED, naming the unverified methods, when incomplete. */
  async assertContactVerified(userId: string): Promise<void> {
    const { complete, missing } = await this.checkStudentContactVerification(userId);
    if (!complete) {
      throw new AppError('CONTACT_VERIFICATION_REQUIRED', {
        details: missing.map((type) => ({ field: type, issue: 'Not verified.' })),
      });
    }
  }

  /** validateOtp (§2.6). Runs inside the locked transaction; updates attempt counts only. */
  private async validateOtp(
    repository: ContactVerificationRepository,
    row: ChallengeRow,
    otp: string,
    policy: OtpPolicy,
    now: Date,
  ): Promise<OtpAttemptResult> {
    if (row.verified_at) return 'ALREADY_VERIFIED';
    if (row.attempt_count >= policy.maxAttempts) return 'ATTEMPTS_EXCEEDED';
    if (row.expires_at.getTime() <= now.getTime()) return 'EXPIRED';
    if (this.hasher.matches(row.id, row.type, otp, row.otp_hash)) return 'SUCCESS';
    await repository.incrementAttempts(row.id);
    return 'INVALID';
  }

  private async deliver(
    student: Student,
    challenge: Pick<ChallengeRow, 'id' | 'type' | 'last_sent_at'>,
    code: string,
    policy: OtpPolicy,
    options: { refundOnFailure: boolean },
  ): Promise<void> {
    const repository = this.repository();
    try {
      await sendOtpNotification(this.deps.integrations, {
        type: challenge.type,
        destination: challenge.type === 'email' ? student.email : student.mobile,
        code,
        ttlSeconds: policy.ttlSeconds,
        idempotencyKey: `${challenge.id}:${String(challenge.last_sent_at.getTime())}`,
      });
    } catch (error: unknown) {
      await repository.recordDelivery(
        challenge.id,
        challenge.last_sent_at,
        'FAILED',
        options.refundOnFailure,
      );
      // The code and destination are never logged.
      this.deps.logger.warn(
        { err: error, verificationId: challenge.id, type: challenge.type },
        'otp delivery failed',
      );
      await this.audit(
        'auth.otp.delivery-failed',
        student,
        challenge.id,
        { type: challenge.type },
        'failure',
      );
      throw new AppError('OTP_DELIVERY_FAILED', { cause: error });
    }
    await repository.recordDelivery(challenge.id, challenge.last_sent_at, 'SENT', false);
  }

  private async channelAfterSend(student: Student, type: ContactType, policy: OtpPolicy) {
    const row = await this.repository().findChallenge(student.id, type);
    return this.channelDto(student, type, row, policy, this.now());
  }

  private channelDto(
    student: Student,
    type: ContactType,
    row: ChallengeRow | undefined,
    policy: OtpPolicy,
    now: Date,
  ): ChannelStateDto {
    return {
      ...describeChannel(type, row, this.isVerified(student, type), policy, now),
      destination: type === 'email' ? maskEmail(student.email) : maskPhone(student.mobile),
    };
  }

  /** The registration-flow user must still exist and be a student. Otherwise: 401, no detail. */
  private async loadStudent(userId: string): Promise<Student> {
    const student = await this.repository().findStudent(userId);
    if (!student?.is_student) throw AppError.unauthenticated();
    return student;
  }

  private isVerified(student: Student, type: ContactType): boolean {
    return type === 'email' ? student.email_verified : student.mobile_verified;
  }

  private policyFor(student: Student): Promise<OtpPolicy> {
    return resolveOtpPolicy(
      this.deps.config.auth.otp,
      this.deps.tenantSettings,
      student.organization_id,
    );
  }

  private audit(
    action: string,
    student: Student,
    verificationId: string,
    metadata: Record<string, unknown>,
    outcome: 'success' | 'failure' = 'success',
  ) {
    return this.deps.audit.record({
      action,
      outcome,
      actor: { type: 'user', id: student.id },
      tenant: { organizationId: student.organization_id, schoolId: student.school_id },
      resource: { type: 'otp-verification', id: verificationId },
      metadata,
    });
  }

  private repository() {
    return new ContactVerificationRepository(this.deps.db);
  }

  private newCode(): string {
    return this.deps.generateOtp ? this.deps.generateOtp() : generateOtp(6);
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}
