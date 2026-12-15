import type { AppConfig } from '../../config/index.js';

import {
  DEFAULT_PRACTICE_ANALYTICS_MIN_QUESTIONS,
  DEFAULT_PRACTICE_DAILY_LIMIT,
  DEFAULT_PRACTICE_VISITOR_DAILY_LIMIT,
} from './known-settings.js';

/**
 * The configuration catalog (ADR 0011): every setting the System Settings screen manages, with
 * its type, default, bounds, unit and rules. Values are stored per organization in
 * `system_settings` (ORGANIZATION scope, one row per key); a key without a row uses its default.
 * Pure, so the rules are unit-tested and shared by validation, update and history.
 */

export const SETTING_CATEGORIES = [
  'REGISTRATION',
  'PRACTICE',
  'QUESTIONS',
  'AUTHENTICATION',
  'REATTEMPT',
  'PROCTORING',
  'NOTIFICATIONS',
  'MAINTENANCE',
] as const;
export type SettingCategory = (typeof SETTING_CATEGORIES)[number];

/** DATE values are ISO calendar dates ("YYYY-MM-DD"); an empty string means "not set". */
export const SETTING_DATA_TYPES = ['NUMBER', 'BOOLEAN', 'ENUM', 'TEXT', 'DATE'] as const;
export type SettingDataType = (typeof SETTING_DATA_TYPES)[number];

export type SettingValue = number | boolean | string;

export interface SettingDefinition {
  readonly key: string;
  readonly category: SettingCategory;
  readonly label: string;
  readonly description: string;
  readonly dataType: SettingDataType;
  readonly defaultValue: SettingValue;
  readonly min?: number;
  readonly max?: number;
  readonly unit?: string;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly maxLength?: number;
  /** Changing it needs an explicit acknowledgement (`acknowledgeSensitive`). */
  readonly sensitive: boolean;
  /** Its values are never shown in the change history. */
  readonly restricted: boolean;
  /** False when it may not be changed (shown read-only with `lockedReason`). */
  readonly editable: boolean;
  readonly lockedReason?: string;
  /**
   * Whether running code reads it today. Settings of features that do not exist yet are stored
   * and validated, and take effect when the feature is built.
   */
  readonly inEffect: boolean;
  readonly effectNote?: string;
}

const NOT_BUILT = (feature: string) => `Saved now; it takes effect when ${feature} is built.`;

/** Setting keys read by other modules. */
export const SETTING_KEYS = {
  ageCutoffDate: 'registration.age-cutoff-date',
  dailyPracticeLimit: 'practice.daily-limit',
  visitorPracticeLimit: 'practice.visitor-daily-limit',
  analyticsMinQuestions: 'practice.analytics-min-questions',
  otpValiditySeconds: 'auth.otp-validity-seconds',
  lockoutMaxAttempts: 'auth.lockout.max-attempts',
  lockoutDurationMinutes: 'auth.lockout.duration-minutes',
  lockoutResetWindowMinutes: 'auth.lockout.reset-window-minutes',
  reattemptsEnabled: 'reattempts.enabled',
  reattemptsMaxCount: 'reattempts.max-count',
  reattemptsEligibility: 'reattempts.eligibility',
  reattemptsCooldownHours: 'reattempts.cooldown-hours',
  snapshotIntervalSeconds: 'proctoring.snapshot-interval-seconds',
  violationWarningThreshold: 'proctoring.warning-threshold',
  violationDisqualifyThreshold: 'proctoring.disqualification-threshold',
  bannerEnabled: 'maintenance.banner-enabled',
  bannerMessage: 'maintenance.banner-message',
  /** Read by question-import (`AUTO_APPROVE_SETTING_KEY`); keep the two in step. */
  importAutoApprove: 'questions.import-auto-approve',
} as const;

/** Email / SMS templates the platform sends. Only some may be switched off. */
export const NOTIFICATION_TEMPLATES = [
  {
    id: 'contact-request-received',
    label: 'New enquiry alert',
    description: 'Emails staff when a visitor sends the contact form.',
    editable: true,
  },
  {
    id: 'contact-verification-otp',
    label: 'Contact verification code',
    description: 'One-time code that verifies a student’s email address or mobile number.',
    editable: false,
    lockedReason: 'Required to register: students cannot verify their contacts without it.',
  },
  {
    id: 'password-reset-link',
    label: 'Password reset',
    description: 'Single-use link or code to choose a new password.',
    editable: false,
    lockedReason: 'Required for account recovery.',
  },
  {
    id: 'school-admin-invitation',
    label: 'School Admin invitation',
    description: 'Invites a new School Admin to set a password.',
    editable: false,
    lockedReason: 'Required to onboard School Admins.',
  },
] as const;

export const templateKey = (id: string) => `notifications.template.${id}.enabled`;

export const BANNER_MAX_LENGTH = 300;

/** The catalog, with defaults taken from the deployment's environment where one exists. */
export function settingCatalog(config: Pick<AppConfig, 'auth'>): readonly SettingDefinition[] {
  const { otp, login } = config.auth;
  return [
    {
      key: SETTING_KEYS.ageCutoffDate,
      category: 'REGISTRATION',
      label: 'Age cut-off date',
      description:
        'Student ages are counted on this date for registration, category assignment and the eligibility checker. Leave it empty to count ages on the day of registration.',
      dataType: 'DATE',
      defaultValue: '',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: true,
      effectNote:
        'Applies to new registrations and to category re-evaluation when an admin changes a grade or date of birth. Existing categories are not recalculated when this date changes.',
    },
    {
      key: SETTING_KEYS.dailyPracticeLimit,
      category: 'PRACTICE',
      label: 'Daily practice limit',
      description:
        'How many practice tests a student may start per day (a category can override it on its exam configuration).',
      dataType: 'NUMBER',
      defaultValue: DEFAULT_PRACTICE_DAILY_LIMIT,
      min: 1,
      max: 50,
      unit: 'attempts per day',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: true,
    },
    {
      key: SETTING_KEYS.analyticsMinQuestions,
      category: 'PRACTICE',
      label: 'Minimum questions to rate a practice topic',
      description:
        "How many questions of one topic a student's practice history must include before the analytics call the topic strong or weak. Below it the topic shows as not enough data.",
      dataType: 'NUMBER',
      defaultValue: DEFAULT_PRACTICE_ANALYTICS_MIN_QUESTIONS,
      min: 1,
      max: 100,
      unit: 'questions',
      sensitive: false,
      restricted: false,
      editable: true,
      inEffect: true,
    },
    {
      key: SETTING_KEYS.visitorPracticeLimit,
      category: 'PRACTICE',
      label: 'Daily practice limit for visitors',
      description:
        'How many practice tests a visitor without an account may start per day from one network address. 0 means no limit (the default). A school or office sharing one address shares this allowance.',
      dataType: 'NUMBER',
      defaultValue: DEFAULT_PRACTICE_VISITOR_DAILY_LIMIT,
      min: 0,
      max: 200,
      unit: 'attempts per day',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: true,
    },
    {
      key: SETTING_KEYS.otpValiditySeconds,
      category: 'AUTHENTICATION',
      label: 'OTP validity',
      description: 'How long a verification code sent by email or SMS stays valid.',
      dataType: 'NUMBER',
      defaultValue: otp.ttlSeconds,
      min: 60,
      max: 3_600,
      unit: 'seconds',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: true,
    },
    {
      key: SETTING_KEYS.lockoutMaxAttempts,
      category: 'AUTHENTICATION',
      label: 'Failed sign-ins before lockout',
      description: 'Wrong passwords in a row that lock the account temporarily.',
      dataType: 'NUMBER',
      defaultValue: login.lockout.maxAttempts,
      min: 3,
      max: 20,
      unit: 'attempts',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: true,
    },
    {
      key: SETTING_KEYS.lockoutDurationMinutes,
      category: 'AUTHENTICATION',
      label: 'Lockout duration',
      description: 'How long a locked account stays locked.',
      dataType: 'NUMBER',
      defaultValue: login.lockout.durationMinutes,
      min: 1,
      max: 1_440,
      unit: 'minutes',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: true,
    },
    {
      key: SETTING_KEYS.lockoutResetWindowMinutes,
      category: 'AUTHENTICATION',
      label: 'Failure counting window',
      description:
        'Failed sign-ins further apart than this start counting again. It must be at least the lockout duration.',
      dataType: 'NUMBER',
      defaultValue: login.lockout.resetWindowMinutes,
      min: 1,
      max: 1_440,
      unit: 'minutes',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: true,
    },
    {
      key: SETTING_KEYS.reattemptsEnabled,
      category: 'REATTEMPT',
      label: 'Allow re-attempts',
      description: 'Whether students may attempt an exam again.',
      dataType: 'BOOLEAN',
      defaultValue: false,
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: false,
      effectNote: NOT_BUILT('exam attempts'),
    },
    {
      key: SETTING_KEYS.reattemptsMaxCount,
      category: 'REATTEMPT',
      label: 'Maximum re-attempts',
      description: 'Re-attempts allowed per exam, on top of the first attempt.',
      dataType: 'NUMBER',
      defaultValue: 1,
      min: 1,
      max: 5,
      unit: 're-attempts',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: false,
      effectNote: NOT_BUILT('exam attempts'),
    },
    {
      key: SETTING_KEYS.reattemptsEligibility,
      category: 'REATTEMPT',
      label: 'Who may re-attempt',
      description: 'Which students are eligible for a re-attempt.',
      dataType: 'ENUM',
      defaultValue: 'FAILED_ONLY',
      options: [
        { value: 'FAILED_ONLY', label: 'Only students who did not pass' },
        { value: 'NOT_DISQUALIFIED', label: 'Anyone whose attempt was not disqualified' },
        { value: 'ANY_COMPLETED', label: 'Anyone who finished an attempt' },
      ],
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: false,
      effectNote: NOT_BUILT('exam attempts'),
    },
    {
      key: SETTING_KEYS.reattemptsCooldownHours,
      category: 'REATTEMPT',
      label: 'Wait before a re-attempt',
      description: 'Minimum time between the end of one attempt and the start of the next.',
      dataType: 'NUMBER',
      defaultValue: 24,
      min: 0,
      max: 720,
      unit: 'hours',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: false,
      effectNote: NOT_BUILT('exam attempts'),
    },
    {
      key: SETTING_KEYS.snapshotIntervalSeconds,
      category: 'PROCTORING',
      label: 'Webcam snapshot interval',
      description: 'Default time between webcam snapshots during a proctored exam.',
      dataType: 'NUMBER',
      defaultValue: 60,
      min: 15,
      max: 600,
      unit: 'seconds',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: false,
      effectNote: NOT_BUILT('the proctored exam player'),
    },
    {
      key: SETTING_KEYS.violationWarningThreshold,
      category: 'PROCTORING',
      label: 'Violations before a warning',
      description: 'Proctoring violations in one attempt before the student is warned.',
      dataType: 'NUMBER',
      defaultValue: 3,
      min: 1,
      max: 50,
      unit: 'violations',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: false,
      effectNote: NOT_BUILT('the proctored exam player'),
    },
    {
      key: SETTING_KEYS.violationDisqualifyThreshold,
      category: 'PROCTORING',
      label: 'Violations before review for disqualification',
      description:
        'Proctoring violations in one attempt before it is sent for disqualification review. Must be higher than the warning threshold.',
      dataType: 'NUMBER',
      defaultValue: 10,
      min: 2,
      max: 100,
      unit: 'violations',
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: false,
      effectNote: NOT_BUILT('the proctored exam player'),
    },
    ...NOTIFICATION_TEMPLATES.map((template): SettingDefinition => ({
      key: templateKey(template.id),
      category: 'NOTIFICATIONS',
      label: template.label,
      description: template.description,
      dataType: 'BOOLEAN',
      defaultValue: true,
      sensitive: false,
      restricted: false,
      editable: template.editable,
      ...('lockedReason' in template ? { lockedReason: template.lockedReason } : {}),
      inEffect: true,
    })),
    {
      key: SETTING_KEYS.importAutoApprove,
      category: 'QUESTIONS',
      label: 'Approve imported questions',
      description:
        'Lets admins who may review questions import them as already approved. When off, every imported question waits for review in the question bank.',
      dataType: 'BOOLEAN',
      defaultValue: false,
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: true,
    },
    {
      key: SETTING_KEYS.bannerMessage,
      category: 'MAINTENANCE',
      label: 'Banner message',
      description: 'Shown at the top of every page while the banner is on. Plain text only.',
      dataType: 'TEXT',
      defaultValue: '',
      maxLength: BANNER_MAX_LENGTH,
      sensitive: false,
      restricted: false,
      editable: true,
      inEffect: true,
    },
    {
      key: SETTING_KEYS.bannerEnabled,
      category: 'MAINTENANCE',
      label: 'Show the maintenance banner',
      description: 'Turns the banner on or off for every visitor and user.',
      dataType: 'BOOLEAN',
      defaultValue: false,
      sensitive: true,
      restricted: false,
      editable: true,
      inEffect: true,
    },
  ];
}

const isControl = (code: number) =>
  (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127;

/** Plain text: control characters removed, line breaks collapsed to spaces, trimmed. */
export function sanitizeText(value: string): string {
  return Array.from(value)
    .filter((character) => !isControl(character.charCodeAt(0)))
    .join('')
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .trim();
}

/** True for a real ISO calendar date such as "2027-06-01" (not "2027-02-30"). */
export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** Checks one value against its definition; returns the normalized value or an issue. */
export function checkValue(
  definition: SettingDefinition,
  value: unknown,
): { ok: true; value: SettingValue } | { ok: false; issue: string } {
  switch (definition.dataType) {
    case 'NUMBER': {
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        return { ok: false, issue: 'Enter a whole number.' };
      }
      const { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = definition;
      if (value < min || value > max) {
        return { ok: false, issue: `Value must be between ${String(min)} and ${String(max)}.` };
      }
      return { ok: true, value };
    }
    case 'BOOLEAN':
      return typeof value === 'boolean'
        ? { ok: true, value }
        : { ok: false, issue: 'Must be on or off.' };
    case 'ENUM':
      return typeof value === 'string' &&
        definition.options?.some((option) => option.value === value)
        ? { ok: true, value }
        : { ok: false, issue: 'Choose one of the listed options.' };
    case 'DATE':
      return typeof value === 'string' && (value === '' || isCalendarDate(value))
        ? { ok: true, value }
        : { ok: false, issue: 'Enter a date in the format YYYY-MM-DD, or leave it empty.' };
    case 'TEXT': {
      if (typeof value !== 'string') return { ok: false, issue: 'Must be text.' };
      const clean = sanitizeText(value);
      if (/[<>]/.test(clean)) return { ok: false, issue: 'Use plain text without < or >.' };
      if (definition.maxLength !== undefined && clean.length > definition.maxLength) {
        return { ok: false, issue: `Use at most ${String(definition.maxLength)} characters.` };
      }
      return { ok: true, value: clean };
    }
    default:
      return { ok: false, issue: 'Unsupported setting type.' };
  }
}

export interface RuleViolation {
  readonly keys: readonly string[];
  readonly issue: string;
}

/**
 * Rules between settings, checked on the values that would be in effect after the change.
 * Only rules touching a changed key are reported, so an old inconsistent combination never
 * blocks an unrelated save.
 */
export function checkRules(
  effective: ReadonlyMap<string, SettingValue>,
  changedKeys: ReadonlySet<string>,
): RuleViolation[] {
  const violations: RuleViolation[] = [];
  const number = (key: string) => effective.get(key) as number;
  const touches = (...keys: string[]) => keys.some((key) => changedKeys.has(key));

  if (
    touches(SETTING_KEYS.lockoutDurationMinutes, SETTING_KEYS.lockoutResetWindowMinutes) &&
    number(SETTING_KEYS.lockoutResetWindowMinutes) < number(SETTING_KEYS.lockoutDurationMinutes)
  ) {
    violations.push({
      keys: [SETTING_KEYS.lockoutResetWindowMinutes, SETTING_KEYS.lockoutDurationMinutes],
      issue: 'The failure counting window must be at least as long as the lockout duration.',
    });
  }
  if (
    touches(SETTING_KEYS.violationWarningThreshold, SETTING_KEYS.violationDisqualifyThreshold) &&
    number(SETTING_KEYS.violationDisqualifyThreshold) <=
      number(SETTING_KEYS.violationWarningThreshold)
  ) {
    violations.push({
      keys: [SETTING_KEYS.violationDisqualifyThreshold, SETTING_KEYS.violationWarningThreshold],
      issue: 'The disqualification threshold must be higher than the warning threshold.',
    });
  }
  if (
    touches(SETTING_KEYS.bannerEnabled, SETTING_KEYS.bannerMessage) &&
    effective.get(SETTING_KEYS.bannerEnabled) === true &&
    String(effective.get(SETTING_KEYS.bannerMessage) ?? '') === ''
  ) {
    violations.push({
      keys: [SETTING_KEYS.bannerEnabled, SETTING_KEYS.bannerMessage],
      issue: 'Write a banner message before turning the banner on.',
    });
  }
  return violations;
}

/** Every key the configuration service owns; the raw settings API refuses to write them. */
export const MANAGED_SETTING_KEYS: ReadonlySet<string> = new Set<string>([
  ...Object.values(SETTING_KEYS),
  ...NOTIFICATION_TEMPLATES.map((template) => templateKey(template.id)),
]);
