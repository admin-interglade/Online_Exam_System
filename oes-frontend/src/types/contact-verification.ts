/**
 * Contact verification by OTP (OES-34). Contract: oes-backend `GET /auth/verification-status`,
 * `POST /auth/send-otp`, `/auth/resend-otp`, `/auth/verify-otp` (OpenAPI:
 * ContactVerificationStatus, ContactVerificationChannel, VerifyOtpResult).
 * The backend's state is authoritative: the UI only displays it.
 */

export type ContactType = 'email' | 'mobile';

export type ChannelStatus = 'NOT_SENT' | 'PENDING' | 'VERIFIED' | 'EXPIRED' | 'FAILED';

export type ChannelFailureReason = 'ATTEMPTS_EXCEEDED' | 'DELIVERY_FAILED';

export type NextRegistrationStep = 'VERIFY_CONTACT' | 'PAY_REGISTRATION_FEE';

export interface VerificationChannel {
  type: ContactType;
  status: ChannelStatus;
  failureReason: ChannelFailureReason | null;
  /** Masked by the backend, e.g. "a***@example.com" or "******3210". */
  destination: string;
  verificationId: string | null;
  /** Seconds from when the response was received. */
  expiresInSeconds: number | null;
  attemptsRemaining: number;
  resendsRemaining: number;
  /** 0 = may resend now; null = resending is not possible. */
  resendAvailableInSeconds: number | null;
}

export interface OtpPolicySummary {
  otpLength: number;
  ttlSeconds: number;
  maxAttempts: number;
  maxResends: number;
  resendCooldownSeconds: number;
}

export interface VerificationStatus {
  complete: boolean;
  nextStep: NextRegistrationStep;
  channels: VerificationChannel[];
  policy: OtpPolicySummary;
}

export interface VerifyOtpResult {
  type: ContactType;
  complete: boolean;
  nextStep: NextRegistrationStep;
}
