import type { ZodType } from 'zod';

import type { TenantRef } from '../common/security/tenant.js';

/**
 * Extension points for configuration that is not environment-wide. The foundation provides
 * only the contracts and safe defaults. A future configuration module supplies
 * database-backed implementations without changing callers.
 */

export interface FeatureFlagContext {
  readonly tenant?: TenantRef | null;
  readonly userId?: string;
}

/** Answers "is this capability on?" Flag keys are kebab-case, e.g. `exam-proctoring-v2`. */
export interface FeatureFlagProvider {
  isEnabled(flag: string, context?: FeatureFlagContext): Promise<boolean>;
}

/**
 * Settings scoped to an organization or school (branding, locale, limits...). Values are
 * validated with the caller's schema, so a malformed stored value never reaches business code.
 */
export interface TenantSettingsProvider {
  get<T>(tenant: TenantRef, key: string, schema: ZodType<T>): Promise<T | undefined>;
}

/** Flags enabled for the whole deployment via `FEATURE_FLAGS`. Unknown flags are off. */
export class StaticFeatureFlagProvider implements FeatureFlagProvider {
  private readonly enabled: ReadonlySet<string>;

  constructor(enabledFlags: readonly string[]) {
    this.enabled = new Set(enabledFlags);
  }

  isEnabled(flag: string): Promise<boolean> {
    return Promise.resolve(this.enabled.has(flag));
  }
}

/** Default until tenant configuration exists: every key is unset, so callers use defaults. */
export class EmptyTenantSettingsProvider implements TenantSettingsProvider {
  get<T>(): Promise<T | undefined> {
    return Promise.resolve(undefined);
  }
}
