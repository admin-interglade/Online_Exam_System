import { z, type ZodType } from 'zod';

/**
 * Settings with a known shape. Writes through the API are validated against these schemas,
 * and readers validate again (`TenantSettingsProvider.get`), so a malformed value can never
 * reach business code or the public website. Add a key here when a module starts reading it.
 */

/** At most two decimal places, without floating-point surprises (499.99 passes). */
const money = z
  .number()
  .min(0, 'must not be negative')
  .max(1_000_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    error: 'must have at most two decimal places',
  });

/**
 * The student registration fee (OES-26, OES-29): read by the public landing page and by the
 * payment flow. Set it at ORGANIZATION scope; changing it needs no frontend deployment.
 */
export const REGISTRATION_FEE_SETTING = {
  key: 'payments.registration-fee',
  schema: z.strictObject({
    amount: money,
    currency: z.string().regex(/^[A-Z]{3}$/, 'must be an ISO 4217 code, e.g. INR'),
  }),
} as const;

export type RegistrationFeeSetting = z.infer<typeof REGISTRATION_FEE_SETTING.schema>;

/**
 * Practice tests a student may complete per day (student dashboard, R18). The frontend never
 * hardcodes it; callers fall back to `DEFAULT_PRACTICE_DAILY_LIMIT` when it is unset.
 */
export const PRACTICE_DAILY_LIMIT_SETTING = {
  key: 'practice.daily-limit',
  schema: z.strictObject({ limit: z.number().int().min(1).max(1000) }),
} as const;

export type PracticeDailyLimitSetting = z.infer<typeof PRACTICE_DAILY_LIMIT_SETTING.schema>;

export const DEFAULT_PRACTICE_DAILY_LIMIT = 10;

export const KNOWN_SETTINGS: ReadonlyMap<string, ZodType> = new Map<string, ZodType>([
  [REGISTRATION_FEE_SETTING.key, REGISTRATION_FEE_SETTING.schema],
  [PRACTICE_DAILY_LIMIT_SETTING.key, PRACTICE_DAILY_LIMIT_SETTING.schema],
]);
