import { normalizeApiError } from '@/services/api/api-error';
import {
  type ChannelStatus,
  type ContactType,
  type VerificationChannel,
} from '@/types/contact-verification';
import { type Tone } from '@/types/ui';

export const CONTACT_LABELS: Readonly<Record<ContactType, string>> = {
  email: 'Email address',
  mobile: 'Mobile number',
};

export const STATUS_BADGES: Readonly<Record<ChannelStatus, { label: string; tone: Tone }>> = {
  NOT_SENT: { label: 'Not sent', tone: 'neutral' },
  PENDING: { label: 'Pending', tone: 'warning' },
  VERIFIED: { label: 'Verified', tone: 'success' },
  EXPIRED: { label: 'Expired', tone: 'neutral' },
  FAILED: { label: 'Failed', tone: 'error' },
};

export const VERIFICATION_MESSAGES = {
  otpRequired: 'Enter the 6-digit code.',
  otpFormat: 'The code is 6 digits, numbers only.',
  incorrect: (attemptsLeft: number) =>
    attemptsLeft > 0
      ? `That code is incorrect. ${String(attemptsLeft)} ${attemptsLeft === 1 ? 'attempt' : 'attempts'} left.`
      : 'That code is incorrect, and no attempts are left for it. Request a new code.',
  expired: 'This code has expired. Request a new code.',
  attemptsExceeded: 'Too many incorrect attempts for this code. Request a new code.',
  alreadyVerified: 'This contact detail is already verified.',
  cooldown: 'Please wait a little before requesting another code.',
  resendLimit: 'You have used all your new codes for this contact detail.',
  deliveryFailed: "We couldn't send the code. Please try again.",
  sessionEnded:
    'Your registration session in this browser has ended. Codes can only be verified from the browser used to register.',
  generic: 'Something went wrong. Please try again.',
} as const;

/** Digits only, at most `length`: "123 456" or "123-456" pasted from a message → "123456". */
export function sanitizeOtp(text: string, length = 6): string {
  return text.replace(/\D/g, '').slice(0, length);
}

/** Input check only; whether the code is right is decided by the backend. */
export function validateOtp(code: string, length = 6): string | undefined {
  if (code === '') return VERIFICATION_MESSAGES.otpRequired;
  return new RegExp(`^\\d{${String(length)}}$`).test(code)
    ? undefined
    : VERIFICATION_MESSAGES.otpFormat;
}

/** "9:05" for 545 seconds. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

/** "10 minutes" for 600 seconds. */
export function describeValidity(ttlSeconds: number): string {
  const minutes = Math.round(ttlSeconds / 60);
  return `${String(minutes)} minute${minutes === 1 ? '' : 's'}`;
}

/**
 * Our own copy for a failed send, resend or verify. Branches on the backend's error code; the
 * backend's message is never shown. `channel` is the latest server state, after refetching.
 */
export function verificationErrorMessage(
  error: unknown,
  channel: VerificationChannel | undefined,
): string {
  const apiError = normalizeApiError(error);
  switch (apiError.code) {
    case 'OTP_INVALID':
      return VERIFICATION_MESSAGES.incorrect(channel?.attemptsRemaining ?? 0);
    case 'OTP_EXPIRED':
      return VERIFICATION_MESSAGES.expired;
    case 'OTP_ATTEMPTS_EXCEEDED':
      return VERIFICATION_MESSAGES.attemptsExceeded;
    case 'OTP_ALREADY_USED':
      return VERIFICATION_MESSAGES.alreadyVerified;
    case 'OTP_RESEND_COOLDOWN':
      return VERIFICATION_MESSAGES.cooldown;
    case 'OTP_RESEND_LIMIT':
      return VERIFICATION_MESSAGES.resendLimit;
    case 'OTP_DELIVERY_FAILED':
      return VERIFICATION_MESSAGES.deliveryFailed;
    case 'UNAUTHENTICATED':
      return VERIFICATION_MESSAGES.sessionEnded;
    default:
      break;
  }
  switch (apiError.kind) {
    case 'network':
    case 'timeout':
    case 'rateLimited':
    case 'server':
      return apiError.userMessage;
    default:
      return VERIFICATION_MESSAGES.generic;
  }
}

/** True when no code can be used any more and no new one can be requested. */
export function isStuck(channel: VerificationChannel): boolean {
  return (
    channel.status !== 'VERIFIED' &&
    channel.status !== 'PENDING' &&
    channel.status !== 'NOT_SENT' &&
    channel.resendAvailableInSeconds === null
  );
}
