import { http } from '@/services/api/api-client';
import { AUTH_ENDPOINTS } from '@/services/endpoints';
import {
  type ChangePasswordRequest,
  type ChangePasswordResult,
  type ForgotPasswordRequest,
  type ForgotPasswordResult,
  type RecoveryPolicy,
  type ResetPasswordRequest,
} from '@/types/password-recovery';

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback;
}

/** Used when the response is missing a value; the backend enforces the real policy anyway. */
export const DEFAULT_RECOVERY_POLICY: RecoveryPolicy = {
  linkTtlMinutes: 30,
  otpLength: 6,
  otpTtlSeconds: 600,
  resendCooldownSeconds: 60,
  maxResends: 4,
  password: { minLength: 12, maxLength: 128 },
};

/** Narrowing parser for `{ data: { policy } }`; unknown or missing values fall back safely. */
export function parseRecoveryPolicy(payload: unknown): RecoveryPolicy {
  const data = isRecord(payload) && isRecord(payload.data) ? payload.data : {};
  const policy = isRecord(data.policy) ? data.policy : {};
  const password = isRecord(policy.password) ? policy.password : {};
  const fallback = DEFAULT_RECOVERY_POLICY;
  return {
    linkTtlMinutes: positiveInt(policy.linkTtlMinutes, fallback.linkTtlMinutes),
    otpLength: positiveInt(policy.otpLength, fallback.otpLength),
    otpTtlSeconds: positiveInt(policy.otpTtlSeconds, fallback.otpTtlSeconds),
    resendCooldownSeconds: positiveInt(
      policy.resendCooldownSeconds,
      fallback.resendCooldownSeconds,
    ),
    maxResends: positiveInt(policy.maxResends, fallback.maxResends),
    password: {
      minLength: positiveInt(password.minLength, fallback.password.minLength),
      maxLength: positiveInt(password.maxLength, fallback.password.maxLength),
    },
  };
}

/**
 * Narrowing parser for the R5 answer `{ data: { otherSessionsRevoked, nextStep } }`. Anything
 * but an explicit CONTINUE is treated as "sign in again", the safe reading of an odd answer.
 */
export function parseChangePasswordResult(payload: unknown): ChangePasswordResult {
  const data = isRecord(payload) && isRecord(payload.data) ? payload.data : {};
  return {
    otherSessionsRevoked: positiveInt(data.otherSessionsRevoked, 0),
    signInRequired: data.nextStep !== 'CONTINUE',
  };
}

/**
 * Password recovery (R3, R4) and change (R5). Nothing here is stored: tokens, codes and
 * passwords travel in request bodies only, and responses carry none of them.
 * `skipAuthHandling`: a 401 from these routes never means "your session expired".
 */
export const passwordRecoveryService = {
  async requestReset(request: ForgotPasswordRequest): Promise<ForgotPasswordResult> {
    const payload = await http.post<unknown>(AUTH_ENDPOINTS.forgotPassword, request, {
      skipAuthHandling: true,
    });
    return { method: request.method, policy: parseRecoveryPolicy(payload) };
  },

  async resetPassword(request: ResetPasswordRequest): Promise<void> {
    await http.post<unknown>(AUTH_ENDPOINTS.resetPassword, request, { skipAuthHandling: true });
  },

  /** Passwords are sent exactly as typed and never stored or logged. */
  async changePassword(request: ChangePasswordRequest): Promise<ChangePasswordResult> {
    const payload = await http.put<unknown>(AUTH_ENDPOINTS.changePassword, {
      currentPassword: request.currentPassword,
      newPassword: request.newPassword,
      confirmPassword: request.confirmPassword,
    });
    return parseChangePasswordResult(payload);
  },
};
