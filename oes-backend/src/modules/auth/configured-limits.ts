import { z } from 'zod';

import type { AppConfig } from '../../config/index.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import { SETTING_KEYS } from '../system-settings/index.js';

/**
 * Authentication limits an organization can change on the System Settings screen (ADR 0011).
 * Each value is read when it is used (no cache), so a change applies on every instance at once.
 * A missing or malformed stored value falls back to the environment default.
 */

const minutes = z.int().min(1).max(1_440);

export interface LockoutPolicy {
  readonly maxAttempts: number;
  readonly durationMinutes: number;
  readonly resetWindowMinutes: number;
}

export async function resolveLockoutPolicy(
  config: AppConfig['auth']['login']['lockout'],
  tenantSettings: TenantSettingsProvider | undefined,
  organizationId: string,
): Promise<LockoutPolicy> {
  if (!tenantSettings) return config;
  const tenant = { organizationId };
  const [maxAttempts, durationMinutes, resetWindowMinutes] = await Promise.all([
    tenantSettings.get(tenant, SETTING_KEYS.lockoutMaxAttempts, z.int().min(3).max(20)),
    tenantSettings.get(tenant, SETTING_KEYS.lockoutDurationMinutes, minutes),
    tenantSettings.get(tenant, SETTING_KEYS.lockoutResetWindowMinutes, minutes),
  ]);
  return {
    maxAttempts: maxAttempts ?? config.maxAttempts,
    durationMinutes: durationMinutes ?? config.durationMinutes,
    resetWindowMinutes: resetWindowMinutes ?? config.resetWindowMinutes,
  };
}

export const otpValiditySchema = z.int().min(60).max(3_600);
