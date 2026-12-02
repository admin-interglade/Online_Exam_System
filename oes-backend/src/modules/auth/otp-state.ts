import type { ContactType, OtpVerificationRow } from './auth.tables.js';
import type { OtpPolicy } from './otp-policy.js';

export type ChannelStatus = 'NOT_SENT' | 'PENDING' | 'VERIFIED' | 'EXPIRED' | 'FAILED';
export type ChannelFailureReason = 'ATTEMPTS_EXCEEDED' | 'DELIVERY_FAILED';

/**
 * What the student may see and do for one contact method. Durations are relative (seconds from
 * the server's "now"), so a wrong client clock cannot shift expiry or cooldown.
 */
export interface ChannelState {
  readonly type: ContactType;
  readonly status: ChannelStatus;
  readonly failureReason: ChannelFailureReason | null;
  readonly verificationId: string | null;
  readonly expiresInSeconds: number | null;
  readonly attemptsRemaining: number;
  readonly resendsRemaining: number;
  /** 0 = may resend now; null = resending is not possible (verified, limit reached, not sent). */
  readonly resendAvailableInSeconds: number | null;
}

type ChallengeFields = Pick<
  OtpVerificationRow,
  | 'id'
  | 'expires_at'
  | 'attempt_count'
  | 'resend_count'
  | 'last_sent_at'
  | 'delivery_status'
  | 'verified_at'
>;

const secondsUntil = (at: Date, now: Date) =>
  Math.max(0, Math.ceil((at.getTime() - now.getTime()) / 1000));

export function describeChannel(
  type: ContactType,
  challenge: ChallengeFields | undefined,
  alreadyVerified: boolean,
  policy: OtpPolicy,
  now: Date,
): ChannelState {
  if (!challenge) {
    return {
      type,
      status: alreadyVerified ? 'VERIFIED' : 'NOT_SENT',
      failureReason: null,
      verificationId: null,
      expiresInSeconds: null,
      attemptsRemaining: policy.maxAttempts,
      resendsRemaining: policy.maxResends,
      resendAvailableInSeconds: null,
    };
  }

  const attemptsRemaining = Math.max(0, policy.maxAttempts - challenge.attempt_count);
  const resendsRemaining = Math.max(0, policy.maxResends - challenge.resend_count);
  const base = { type, verificationId: challenge.id, attemptsRemaining, resendsRemaining };

  if (challenge.verified_at || alreadyVerified) {
    return {
      ...base,
      status: 'VERIFIED',
      failureReason: null,
      expiresInSeconds: null,
      resendAvailableInSeconds: null,
    };
  }

  // A failed delivery never consumes a resend or starts a cooldown: the student never got a code.
  if (challenge.delivery_status === 'FAILED') {
    return {
      ...base,
      status: 'FAILED',
      failureReason: 'DELIVERY_FAILED',
      expiresInSeconds: null,
      resendAvailableInSeconds: 0,
    };
  }

  const cooldownEndsAt = new Date(
    challenge.last_sent_at.getTime() + policy.resendCooldownSeconds * 1000,
  );
  const resendAvailableInSeconds = resendsRemaining > 0 ? secondsUntil(cooldownEndsAt, now) : null;

  if (attemptsRemaining === 0) {
    return {
      ...base,
      status: 'FAILED',
      failureReason: 'ATTEMPTS_EXCEEDED',
      expiresInSeconds: null,
      resendAvailableInSeconds,
    };
  }
  if (challenge.expires_at.getTime() <= now.getTime()) {
    return {
      ...base,
      status: 'EXPIRED',
      failureReason: null,
      expiresInSeconds: null,
      resendAvailableInSeconds,
    };
  }
  return {
    ...base,
    status: 'PENDING',
    failureReason: null,
    expiresInSeconds: secondsUntil(challenge.expires_at, now),
    resendAvailableInSeconds,
  };
}
