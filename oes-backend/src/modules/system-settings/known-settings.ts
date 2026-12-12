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
 * A daily limit as stored by either writer: the Settings screen saves a plain number (`20`), the
 * older settings API saves `{ "limit": 20 }`. Both read as `{ limit }`, so a limit changed on the
 * Settings screen is never silently ignored.
 */
function dailyLimitSchema(min = 1) {
  const limit = z.number().int().min(min).max(1000);
  return z.union([limit.transform((value) => ({ limit: value })), z.strictObject({ limit })]);
}

/**
 * Practice tests a student may complete per day (student dashboard, R18). The frontend never
 * hardcodes it; callers fall back to `DEFAULT_PRACTICE_DAILY_LIMIT` when it is unset.
 */
export const PRACTICE_DAILY_LIMIT_SETTING = {
  key: 'practice.daily-limit',
  schema: dailyLimitSchema(),
} as const;

export type PracticeDailyLimitSetting = z.infer<typeof PRACTICE_DAILY_LIMIT_SETTING.schema>;

export const DEFAULT_PRACTICE_DAILY_LIMIT = 10;

/**
 * Practice tests a visitor (no account) may start per day from one network address. **0 means
 * no limit, and that is the default**: visitors are not restricted unless an administrator
 * explicitly configures a limit. A visitor has no identity, so the address is the only handle;
 * a school sharing one address shares the allowance, which is why it is a setting.
 */
export const PRACTICE_VISITOR_DAILY_LIMIT_SETTING = {
  key: 'practice.visitor-daily-limit',
  schema: dailyLimitSchema(0),
} as const;

/** Unrestricted until an administrator configures a limit. */
export const DEFAULT_PRACTICE_VISITOR_DAILY_LIMIT = 0;

/**
 * The fewest questions of one topic a student's practice history must include before the
 * analytics rate the topic (strong or weak). Below it the topic is "not enough data".
 */
export const PRACTICE_ANALYTICS_MIN_QUESTIONS_SETTING = {
  key: 'practice.analytics-min-questions',
  schema: z.number().int().min(1).max(100),
} as const;

export const DEFAULT_PRACTICE_ANALYTICS_MIN_QUESTIONS = 5;

/**
 * Session policy for an organization's administrator portals (ADR 0007): how long a Portal,
 * School or Organization Admin session may stay idle, and how many seconds before that the app
 * warns. Read at sign-in and on every token refresh, so a change applies within one access-token
 * lifetime. Omitted fields fall back to AUTH_ADMIN_IDLE_TIMEOUT_MINUTES / AUTH_IDLE_WARNING_SECONDS.
 */
export const SESSION_POLICY_SETTING = {
  key: 'auth.session-policy',
  schema: z
    .strictObject({
      adminIdleTimeoutMinutes: z.int().min(1).max(480).optional(),
      idleWarningSeconds: z.int().min(0).max(900).optional(),
    })
    .refine(
      (value) =>
        value.adminIdleTimeoutMinutes === undefined ||
        value.idleWarningSeconds === undefined ||
        value.idleWarningSeconds < value.adminIdleTimeoutMinutes * 60,
      { error: 'idleWarningSeconds must be shorter than the idle timeout' },
    ),
} as const;

export type SessionPolicySetting = z.infer<typeof SESSION_POLICY_SETTING.schema>;

/**
 * What the browser checks before an exam (ADR 0022, docs/exam-instructions-api.md): supported
 * browsers, the smallest screen, webcam / microphone / fullscreen and the internet thresholds.
 * Every field is optional and merged over the built-in defaults, so an organization overrides
 * only what it wants to change. Saved through the settings API; the server sends the merged
 * result to the browser, which never carries its own constants.
 */
const REQUIREMENT_LEVEL = z.enum(['REQUIRED', 'OPTIONAL', 'NOT_REQUIRED']);
export const EXAM_SYSTEM_REQUIREMENTS_SETTING = {
  key: 'exams.system-requirements',
  schema: z.strictObject({
    supportedBrowsers: z
      .array(
        z.strictObject({
          name: z.string().trim().min(1).max(40),
          minVersion: z.number().int().min(1).max(1000),
        }),
      )
      .min(1)
      .max(10)
      .optional(),
    minimumScreen: z
      .strictObject({
        width: z.number().int().min(320).max(10_000),
        height: z.number().int().min(240).max(10_000),
      })
      .optional(),
    webcam: REQUIREMENT_LEVEL.optional(),
    microphone: REQUIREMENT_LEVEL.optional(),
    fullscreen: REQUIREMENT_LEVEL.optional(),
    internet: z
      .strictObject({
        maxLatencyMs: z.number().int().min(50).max(10_000).optional(),
        warnLatencyMs: z.number().int().min(10).max(10_000).optional(),
        minDownloadMbps: z.number().min(0).max(1000).nullable().optional(),
        speedTest: z.boolean().optional(),
        speedTestBytes: z.number().int().min(1024).max(131_072).optional(),
      })
      .optional(),
  }),
} as const;

export type SystemRequirementsOverride = z.infer<typeof EXAM_SYSTEM_REQUIREMENTS_SETTING.schema>;

export const KNOWN_SETTINGS: ReadonlyMap<string, ZodType> = new Map<string, ZodType>([
  [REGISTRATION_FEE_SETTING.key, REGISTRATION_FEE_SETTING.schema],
  [PRACTICE_DAILY_LIMIT_SETTING.key, PRACTICE_DAILY_LIMIT_SETTING.schema],
  [PRACTICE_VISITOR_DAILY_LIMIT_SETTING.key, PRACTICE_VISITOR_DAILY_LIMIT_SETTING.schema],
  [PRACTICE_ANALYTICS_MIN_QUESTIONS_SETTING.key, PRACTICE_ANALYTICS_MIN_QUESTIONS_SETTING.schema],
  [SESSION_POLICY_SETTING.key, SESSION_POLICY_SETTING.schema],
  [EXAM_SYSTEM_REQUIREMENTS_SETTING.key, EXAM_SYSTEM_REQUIREMENTS_SETTING.schema],
]);
