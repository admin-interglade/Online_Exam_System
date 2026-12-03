import { z } from 'zod';

import type { AppConfig } from '../../config/index.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import { SETTING_KEYS } from '../system-settings/index.js';

import type { ContactType } from './auth.tables.js';
import { otpValiditySchema } from './configured-limits.js';

/**
 * OTP rules (OES-34 §4). Defaults come from environment variables (AUTH_OTP_*); an organization
 * can override any of them through the configuration service (`auth.otp` tenant setting).
 *
 * Attempt policy (the ticket asks for one documented rule): `maxAttempts` wrong guesses are
 * allowed PER ISSUED CODE. A resent code starts a new allowance, and resends are capped by
 * `maxResends`, so one contact method allows at most (1 + maxResends) × maxAttempts guesses
 * (12 with the defaults, against 10^6 possible codes).
 */
export interface OtpPolicy {
  readonly requiredChannels: readonly ContactType[];
  readonly otpLength: 6;
  readonly ttlSeconds: number;
  readonly maxAttempts: number;
  readonly maxResends: number;
  readonly resendCooldownSeconds: number;
}

export const OTP_POLICY_SETTING_KEY = 'auth.otp';

/** Shape of the `auth.otp` tenant setting. Every field is optional; bounds match env.schema.ts. */
export const otpPolicyOverrideSchema = z
  .object({
    requiredChannels: z.array(z.enum(['email', 'mobile'])).min(1),
    ttlSeconds: z.int().min(60).max(3_600),
    maxAttempts: z.int().min(1).max(10),
    maxResends: z.int().min(0).max(10),
    resendCooldownSeconds: z.int().min(0).max(3_600),
  })
  .partial();

export async function resolveOtpPolicy(
  config: AppConfig['auth']['otp'],
  tenantSettings: TenantSettingsProvider,
  organizationId: string,
): Promise<OtpPolicy> {
  const [override, validity] = await Promise.all([
    tenantSettings.get({ organizationId }, OTP_POLICY_SETTING_KEY, otpPolicyOverrideSchema),
    // The System Settings screen's value (ADR 0011) wins over the older `auth.otp` override.
    tenantSettings.get({ organizationId }, SETTING_KEYS.otpValiditySeconds, otpValiditySchema),
  ]);
  const channels = override?.requiredChannels ?? config.requiredChannels;
  return {
    requiredChannels: (['email', 'mobile'] as const).filter((type) => channels.includes(type)),
    otpLength: 6,
    ttlSeconds: validity ?? override?.ttlSeconds ?? config.ttlSeconds,
    maxAttempts: override?.maxAttempts ?? config.maxAttempts,
    maxResends: override?.maxResends ?? config.maxResends,
    resendCooldownSeconds: override?.resendCooldownSeconds ?? config.resendCooldownSeconds,
  };
}
