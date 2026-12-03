/** `email`: single-use reset link. `mobile`: single-use SMS code. */
export type PasswordRecoveryMethod = 'email' | 'mobile';

/** POST /auth/forgot-password (R3). The identifier is trimmed. */
export interface ForgotPasswordRequest {
  method: PasswordRecoveryMethod;
  identifier: string;
}

/** Deployment-wide settings the next screen needs. Nothing here depends on the account. */
export interface RecoveryPolicy {
  linkTtlMinutes: number;
  otpLength: number;
  otpTtlSeconds: number;
  resendCooldownSeconds: number;
  maxResends: number;
  password: { minLength: number; maxLength: number };
}

/** The generic answer to every recovery request. */
export interface ForgotPasswordResult {
  method: PasswordRecoveryMethod;
  policy: RecoveryPolicy;
}

/** POST /auth/reset-password (R4). Passwords are sent exactly as typed. */
export type ResetPasswordRequest =
  | { method: 'email'; token: string; newPassword: string; confirmPassword: string }
  | {
      method: 'mobile';
      identifier: string;
      otp: string;
      newPassword: string;
      confirmPassword: string;
    };

/** PUT /auth/change-password (R5). */
export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

/** R5 answer. */
export interface ChangePasswordResult {
  /** Sessions on other devices the backend signed out. */
  otherSessionsRevoked: number;
  /**
   * The security policy also ended this session (backend `nextStep: 'SIGN_IN'`): the user must
   * sign in again with the new password. Otherwise this session continues with fresh tokens.
   */
  signInRequired: boolean;
}
