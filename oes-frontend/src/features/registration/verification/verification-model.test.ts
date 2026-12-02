import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { parseVerificationStatus } from '@/services/registration/contact-verification-parsers';

import {
  formatDuration,
  sanitizeOtp,
  validateOtp,
  VERIFICATION_MESSAGES,
  verificationErrorMessage,
} from './verification-model';

describe('verification model', () => {
  it('keeps digits only, up to the code length', () => {
    expect(sanitizeOtp('123 456')).toBe('123456');
    expect(sanitizeOtp('12-34-56-78')).toBe('123456');
    expect(sanitizeOtp('abc')).toBe('');
  });

  it('accepts exactly six digits', () => {
    expect(validateOtp('')).toBe(VERIFICATION_MESSAGES.otpRequired);
    expect(validateOtp('12345')).toBe(VERIFICATION_MESSAGES.otpFormat);
    expect(validateOtp('123456')).toBeUndefined();
  });

  it('formats countdowns', () => {
    expect(formatDuration(600)).toBe('10:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(-3)).toBe('0:00');
  });

  it('maps server codes to our own messages and never shows backend text', () => {
    const error = (code: string, status = 400) =>
      new ApiError(status === 429 ? 'rateLimited' : 'validation', { status, code });
    expect(verificationErrorMessage(error('OTP_EXPIRED'), undefined)).toBe(
      VERIFICATION_MESSAGES.expired,
    );
    expect(verificationErrorMessage(error('OTP_RESEND_LIMIT', 429), undefined)).toBe(
      VERIFICATION_MESSAGES.resendLimit,
    );
    expect(verificationErrorMessage(error('OTP_INVALID'), undefined)).toMatch(/no attempts/);
    expect(verificationErrorMessage(new ApiError('network'), undefined)).toMatch(/connection/);
  });

  it('parses the status envelope and rejects unknown shapes', () => {
    const status = parseVerificationStatus({
      data: {
        complete: false,
        nextStep: 'VERIFY_CONTACT',
        policy: {
          otpLength: 6,
          ttlSeconds: 600,
          maxAttempts: 3,
          maxResends: 3,
          resendCooldownSeconds: 60,
        },
        channels: [
          {
            type: 'email',
            status: 'PENDING',
            failureReason: null,
            destination: 'a***@example.com',
            verificationId: 'v1',
            expiresInSeconds: 590,
            attemptsRemaining: 3,
            resendsRemaining: 3,
            resendAvailableInSeconds: 50,
            otpHash: 'must be dropped',
          },
        ],
      },
    });
    expect(status.channels[0]).not.toHaveProperty('otpHash');
    expect(status.channels[0]?.expiresInSeconds).toBe(590);
    expect(() => parseVerificationStatus({ data: { complete: 'yes' } })).toThrow();
  });
});
