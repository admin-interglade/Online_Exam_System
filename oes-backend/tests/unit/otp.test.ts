import { describe, expect, it, vi } from 'vitest';

import type { TenantSettingsProvider } from '../../src/config/settings.js';
import { createOtpHasher, generateOtp } from '../../src/modules/auth/otp.js';
import { type OtpPolicy, resolveOtpPolicy } from '../../src/modules/auth/otp-policy.js';
import { describeChannel } from '../../src/modules/auth/otp-state.js';

const POLICY: OtpPolicy = {
  requiredChannels: ['email', 'mobile'],
  otpLength: 6,
  ttlSeconds: 600,
  maxAttempts: 3,
  maxResends: 3,
  resendCooldownSeconds: 60,
};

const NOW = new Date('2026-12-02T10:00:00.000Z');
const at = (secondsFromNow: number) => new Date(NOW.getTime() + secondsFromNow * 1000);

function challenge(overrides: Partial<Parameters<typeof describeChannel>[1] & object> = {}) {
  return {
    id: '0193a7c0-0000-7000-8000-000000000001',
    expires_at: at(540),
    attempt_count: 0,
    resend_count: 0,
    last_sent_at: at(-45), // sent 45 s ago; a 60 s cooldown leaves 15 s
    delivery_status: 'SENT' as const,
    verified_at: null,
    ...overrides,
  };
}

describe('generateOtp', () => {
  it('always returns exactly six digits', () => {
    for (let i = 0; i < 200; i += 1) expect(generateOtp()).toMatch(/^\d{6}$/);
  });

  it('draws from the CSPRNG, never Math.random', () => {
    const random = vi.spyOn(Math, 'random');
    generateOtp();
    expect(random).not.toHaveBeenCalled();
  });
});

describe('OTP hasher', () => {
  const hasher = createOtpHasher('test-only-cookie-secret-0123456789abcdef');
  const id = '0193a7c0-0000-7000-8000-000000000001';

  it('stores an HMAC, not the code, and matches only the same code and challenge', () => {
    const hash = hasher.hash(id, 'email', '123456');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('123456');
    expect(hasher.matches(id, 'email', '123456', hash)).toBe(true);
    expect(hasher.matches(id, 'email', '123457', hash)).toBe(false);
    expect(hasher.matches(id, 'mobile', '123456', hash)).toBe(false);
    expect(hasher.matches('0193a7c0-0000-7000-8000-000000000002', 'email', '123456', hash)).toBe(
      false,
    );
  });

  it('depends on the server secret', () => {
    const other = createOtpHasher('another-test-secret-0123456789abcdefgh');
    expect(other.hash(id, 'email', '123456')).not.toBe(hasher.hash(id, 'email', '123456'));
  });
});

describe('describeChannel', () => {
  it('reports a pending code with its expiry and cooldown in seconds', () => {
    expect(describeChannel('email', challenge(), false, POLICY, NOW)).toMatchObject({
      status: 'PENDING',
      expiresInSeconds: 540,
      attemptsRemaining: 3,
      resendsRemaining: 3,
      resendAvailableInSeconds: 15,
    });
  });

  it('reports not sent, verified, expired and locked states', () => {
    expect(describeChannel('email', undefined, false, POLICY, NOW).status).toBe('NOT_SENT');
    expect(describeChannel('email', undefined, true, POLICY, NOW).status).toBe('VERIFIED');
    expect(
      describeChannel('email', challenge({ verified_at: NOW }), false, POLICY, NOW),
    ).toMatchObject({ status: 'VERIFIED', resendAvailableInSeconds: null });
    expect(
      describeChannel('email', challenge({ expires_at: NOW }), false, POLICY, NOW).status,
    ).toBe('EXPIRED');
    expect(
      describeChannel('email', challenge({ attempt_count: 3 }), false, POLICY, NOW),
    ).toMatchObject({ status: 'FAILED', failureReason: 'ATTEMPTS_EXCEEDED', attemptsRemaining: 0 });
  });

  it('allows an immediate resend after a failed delivery, and none once the limit is used', () => {
    expect(
      describeChannel('mobile', challenge({ delivery_status: 'FAILED' }), false, POLICY, NOW),
    ).toMatchObject({
      status: 'FAILED',
      failureReason: 'DELIVERY_FAILED',
      resendAvailableInSeconds: 0,
    });
    expect(
      describeChannel('mobile', challenge({ resend_count: 3 }), false, POLICY, NOW),
    ).toMatchObject({ resendsRemaining: 0, resendAvailableInSeconds: null });
  });
});

describe('resolveOtpPolicy', () => {
  const config = {
    requiredChannels: ['email', 'mobile'] as const,
    ttlSeconds: 600,
    maxAttempts: 3,
    maxResends: 3,
    resendCooldownSeconds: 60,
    rateLimit: { max: 20, windowMs: 600_000 },
  };

  it('uses environment defaults when the organization has no setting', async () => {
    const empty: TenantSettingsProvider = { get: () => Promise.resolve(undefined) };
    expect(await resolveOtpPolicy(config, empty, 'org')).toEqual(POLICY);
  });

  it('applies a validated organization override from the configuration service', async () => {
    const settings: TenantSettingsProvider = {
      get: (_tenant, key, schema) =>
        Promise.resolve(
          key === 'auth.otp'
            ? schema.parse({ ttlSeconds: 300, requiredChannels: ['mobile'] })
            : undefined,
        ),
    };
    expect(await resolveOtpPolicy(config, settings, 'org')).toMatchObject({
      ttlSeconds: 300,
      requiredChannels: ['mobile'],
      maxAttempts: 3,
    });
  });

  it('prefers the OTP validity set on the System Settings screen (ADR 0011)', async () => {
    const settings: TenantSettingsProvider = {
      get: (_tenant, key, schema) =>
        Promise.resolve(
          key === 'auth.otp'
            ? schema.parse({ ttlSeconds: 300 })
            : key === 'auth.otp-validity-seconds'
              ? schema.parse(900)
              : undefined,
        ),
    };
    expect((await resolveOtpPolicy(config, settings, 'org')).ttlSeconds).toBe(900);
  });
});
