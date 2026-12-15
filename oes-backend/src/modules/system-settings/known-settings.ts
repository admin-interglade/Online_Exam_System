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

/**
 * What happens when a student comes back to a running exam (docs/exam-recovery-api.md): the
 * resume policy. Used as the per-template policy and as the organization default
 * (exams.resume-policy); the effective policy is captured on the attempt when it starts.
 * Every field has a default, so a partial object is valid. The exam clock never pauses while
 * the student is offline, so timerContinuesWhileOffline can only be true.
 */
export const resumePolicySchema = z.strictObject({
  enabled: z.boolean().default(true),
  maxResumes: z.number().int().min(0).max(20).default(5),
  allowNewTabResume: z.boolean().default(true),
  allowBrowserRestart: z.boolean().default(true),
  timerContinuesWhileOffline: z
    .literal(true, { error: 'Pausing the exam clock while offline is not supported' })
    .default(true),
});
export type ResumePolicy = z.infer<typeof resumePolicySchema>;

export const DEFAULT_RESUME_POLICY: ResumePolicy = {
  enabled: true,
  maxResumes: 5,
  allowNewTabResume: true,
  allowBrowserRestart: true,
  timerContinuesWhileOffline: true,
};

export const EXAM_RESUME_POLICY_SETTING = {
  key: 'exams.resume-policy',
  schema: resumePolicySchema,
} as const;

/**
 * What the server does when a student's proctoring violations pile up (docs/exam-submission-api.md):
 * the proctoring policy. Used as the per-template policy and as the organization default
 * (exams.proctoring-policy); the effective policy is captured on the attempt when it starts.
 * The server counts the violations from the stored events. From `flagAfter` violations the events
 * are flagged for review; from `maxViolations` the `action` applies (FORCE_SUBMIT ends the exam).
 */
export const PROCTORING_ACTIONS = ['WARN', 'FLAG_FOR_REVIEW', 'FORCE_SUBMIT'] as const;
export const proctoringPolicySchema = z
  .strictObject({
    enabled: z.boolean().default(true),
    maxViolations: z.number().int().min(1).max(50).default(5),
    flagAfter: z.number().int().min(1).max(50).default(3),
    action: z.enum(PROCTORING_ACTIONS).default('FLAG_FOR_REVIEW'),
  })
  .refine((policy) => policy.flagAfter <= policy.maxViolations, {
    path: ['flagAfter'],
    error: 'Flag-after cannot be higher than the maximum number of violations',
  });
export type ProctoringPolicy = z.infer<typeof proctoringPolicySchema>;

export const DEFAULT_PROCTORING_POLICY: ProctoringPolicy = {
  enabled: true,
  maxViolations: 5,
  flagAfter: 3,
  action: 'FLAG_FOR_REVIEW',
};

export const EXAM_PROCTORING_POLICY_SETTING = {
  key: 'exams.proctoring-policy',
  schema: proctoringPolicySchema,
} as const;

/**
 * What happens when a student signs in or opens a running exam from a second device
 * (docs/exam-single-session-api.md). BLOCK_NEW refuses the newcomer; TERMINATE_PREVIOUS signs the
 * first device out and lets the newcomer in. Organization default (exams.concurrent-session-policy);
 * the effective policy is captured on the attempt when it starts.
 */
export const CONCURRENT_SESSION_POLICIES = ['BLOCK_NEW', 'TERMINATE_PREVIOUS'] as const;
export const concurrentSessionPolicySchema = z.enum(CONCURRENT_SESSION_POLICIES);
export type ConcurrentSessionPolicy = z.infer<typeof concurrentSessionPolicySchema>;
export const DEFAULT_CONCURRENT_SESSION_POLICY: ConcurrentSessionPolicy = 'BLOCK_NEW';

export const EXAM_CONCURRENT_SESSION_POLICY_SETTING = {
  key: 'exams.concurrent-session-policy',
  schema: concurrentSessionPolicySchema,
} as const;

/**
 * Pre-exam identity verification (docs/exam-identity-verification-api.md): the organization's
 * override (`exams.identity-verification`), every field optional and merged over the built-in
 * defaults. `required` defaults to the exam's `proctoring_enabled`. The policies say what a
 * reviewable outcome does to the start: ALLOW_WITH_REVIEW lets the student start and flags the
 * attempt for a reviewer; BLOCK refuses the start until a reviewer clears it.
 */
export const IDENTITY_OUTCOME_POLICIES = ['ALLOW_WITH_REVIEW', 'BLOCK'] as const;
export const ID_CARD_REQUIREMENTS = ['NOT_REQUIRED', 'OPTIONAL', 'REQUIRED'] as const;
export const EXAM_IDENTITY_VERIFICATION_SETTING = {
  key: 'exams.identity-verification',
  schema: z.strictObject({
    required: z.boolean().optional(),
    idCard: z.enum(ID_CARD_REQUIREMENTS).optional(),
    /** Minimum similarity (0 to 1) the face-match score must reach to count as a match. */
    faceMatchThreshold: z.number().min(0.5).max(0.99).optional(),
    onMismatch: z.enum(IDENTITY_OUTCOME_POLICIES).optional(),
    onMissingProfilePhoto: z.enum(IDENTITY_OUTCOME_POLICIES).optional(),
    onServiceUnavailable: z.enum(IDENTITY_OUTCOME_POLICIES).optional(),
    /** Selfies (and, separately, ID card images) a student may submit per exam attempt. */
    maxSubmissions: z.number().int().min(1).max(20).optional(),
  }),
} as const;
export type IdentityVerificationOverride = z.infer<
  typeof EXAM_IDENTITY_VERIFICATION_SETTING.schema
>;

/**
 * Webcam and audio monitoring during an exam (docs/exam-monitoring-api.md): the organization's
 * override (`exams.webcam-monitoring`), every field optional and merged over the built-in
 * defaults. `enabled` defaults to the exam's `proctoring_enabled`. Audio monitoring is OFF unless
 * set to OPTIONAL (the student may decline the microphone without any penalty).
 */
export const AUDIO_MONITORING_MODES = ['OFF', 'OPTIONAL'] as const;
export const EXAM_WEBCAM_MONITORING_SETTING = {
  key: 'exams.webcam-monitoring',
  schema: z.strictObject({
    enabled: z.boolean().optional(),
    /** Seconds between periodic snapshots (violations add an immediate one). */
    snapshotIntervalSeconds: z.number().int().min(15).max(600).optional(),
    /** Widest snapshot the browser sends, in pixels (it scales down on slow networks). */
    maxImageWidth: z.number().int().min(160).max(1280).optional(),
    /** JPEG quality the browser starts from, 0.3 to 0.95. */
    imageQuality: z.number().min(0.3).max(0.95).optional(),
    /** Minimum seconds between face-match checks of a snapshot against the verified student. */
    faceMatchIntervalSeconds: z.number().int().min(60).max(3600).optional(),
    /** Similarity below which a snapshot is a potential face mismatch, 0.5 to 0.99. */
    faceMatchThreshold: z.number().min(0.5).max(0.99).optional(),
    audio: z.enum(AUDIO_MONITORING_MODES).optional(),
    /** Seconds of continuous sound above the level that count as sustained talking or noise. */
    audioSustainSeconds: z.number().int().min(3).max(60).optional(),
    /** Snapshots stored per attempt at most (further ones are accepted and dropped). */
    maxSnapshots: z.number().int().min(10).max(1000).optional(),
  }),
} as const;
export type WebcamMonitoringOverride = z.infer<typeof EXAM_WEBCAM_MONITORING_SETTING.schema>;

/**
 * How long proctoring evidence is kept (docs/proctoring-events-api.md): the organization's
 * override (`proctoring.retention`), merged over 90 days for both. Applied when a row is written
 * (`retention_until`), so a change never shortens or extends evidence already stored.
 */
export const DEFAULT_PROCTORING_RETENTION = { eventDays: 90, snapshotDays: 90 } as const;
export const PROCTORING_RETENTION_SETTING = {
  key: 'proctoring.retention',
  schema: z.strictObject({
    /** Days the event log of an attempt is kept, 30 to 730. */
    eventDays: z.number().int().min(30).max(730).optional(),
    /** Days snapshot images are kept, 7 to 730. */
    snapshotDays: z.number().int().min(7).max(730).optional(),
  }),
} as const;
export type ProctoringRetentionOverride = z.infer<typeof PROCTORING_RETENTION_SETTING.schema>;

/**
 * How an attempt is scored (docs/exam-evaluation-api.md): the per-template scoring configuration.
 * Null on a template version = these defaults. The configuration used is copied into each
 * evaluation (`config_snapshot`), so editing a template never rewrites history.
 */
export const TIE_BREAKERS = [
  'MORE_CORRECT',
  'FEWER_INCORRECT',
  'HIGHER_SECTION_SCORE',
  'EARLIER_SUBMISSION',
] as const;
export const MULTIPLE_CHOICE_STRATEGIES = ['ALL_OR_NOTHING', 'PARTIAL_MARKING'] as const;
export const scoringConfigSchema = z.strictObject({
  scorePrecision: z.number().int().min(0).max(4).default(2),
  percentagePrecision: z.number().int().min(0).max(4).default(2),
  allowNegativeScores: z.boolean().default(false),
  multipleChoice: z.enum(MULTIPLE_CHOICE_STRATEGIES).nullable().default(null),
  sectionMinimumPercentage: z.number().min(0).max(100).nullable().default(null),
  tieBreakers: z
    .array(z.enum(TIE_BREAKERS))
    .max(TIE_BREAKERS.length)
    .refine((list) => new Set(list).size === list.length, 'Each tie-breaker can be used once')
    .default([]),
  qualification: z
    .strictObject({
      nextLevel: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9_ -]{1,50}$/, 'Use letters, digits, spaces, hyphens or underscores')
        .nullable()
        .default(null),
    })
    .default({ nextLevel: null }),
  sections: z
    .array(
      z.strictObject({
        position: z.number().int().min(1).max(30),
        marksPerQuestion: z.number().positive().max(1000).optional(),
        negativeMarks: z.number().min(0).max(1000).optional(),
      }),
    )
    .max(30)
    .default([]),
});
export type ScoringConfig = z.infer<typeof scoringConfigSchema>;

export const DEFAULT_SCORING_CONFIG: ScoringConfig = {
  scorePrecision: 2,
  percentagePrecision: 2,
  allowNegativeScores: false,
  multipleChoice: null,
  sectionMinimumPercentage: null,
  tieBreakers: [],
  qualification: { nextLevel: null },
  sections: [],
};

/**
 * Whether students may download their published result as a PDF (docs/student-result-api.md).
 * On unless an organization switches it off; the result page hides the action when it is off.
 */
export const RESULT_DOWNLOAD_SETTING = {
  key: 'results.student-download',
  schema: z.boolean(),
} as const;

export const DEFAULT_RESULT_DOWNLOAD_ENABLED = true;

/**
 * Whether a School Admin may use the admin support lookup (docs/admin-support-api.md, decision 1).
 * Off unless an organization (through its Portal Admin) switches it on; a School Admin then sees
 * only the students of their own school.
 */
export const SUPPORT_SCHOOL_ADMIN_ACCESS_SETTING = {
  key: 'support.school-admin-access',
  schema: z.boolean(),
} as const;

export const DEFAULT_SUPPORT_SCHOOL_ADMIN_ACCESS = false;

/**
 * Personalised improvement plan (docs/improvement-plan-api.md, decision 4): the thresholds that
 * classify a Level 1 section or topic, the target score, and the plan's recommendation limits.
 * Every field is optional and merged over `DEFAULT_IMPROVEMENT_PLAN_CONFIG`; `byLevel` overrides
 * them for one exam level (keyed by the exam level id). The merged values must satisfy
 * `0 < critical < weak <= 100` and `target >= weak`. A plan copies the values it was generated
 * with (`config_snapshot`), so changing this setting never alters an existing plan.
 */
export interface ImprovementPlanConfig {
  weakThresholdPercentage: number;
  criticalThresholdPercentage: number;
  targetScorePercentage: number;
  refreshAfterPracticeTests: number;
  minimumPracticeQuestions: number;
  maxMaterialsPerTopic: number;
  minimumReadSeconds: number;
}

export const DEFAULT_IMPROVEMENT_PLAN_CONFIG: ImprovementPlanConfig = {
  weakThresholdPercentage: 60,
  criticalThresholdPercentage: 40,
  targetScorePercentage: 70,
  refreshAfterPracticeTests: 2,
  minimumPracticeQuestions: 5,
  maxMaterialsPerTopic: 3,
  minimumReadSeconds: 20,
};

/** The reason a merged configuration is not acceptable, or null. */
export function improvementConfigIssue(config: ImprovementPlanConfig): string | null {
  if (!(config.criticalThresholdPercentage > 0)) {
    return 'criticalThresholdPercentage must be greater than 0';
  }
  if (!(config.criticalThresholdPercentage < config.weakThresholdPercentage)) {
    return 'criticalThresholdPercentage must be lower than weakThresholdPercentage';
  }
  if (config.weakThresholdPercentage > 100) return 'weakThresholdPercentage must be at most 100';
  if (config.targetScorePercentage < config.weakThresholdPercentage) {
    return 'targetScorePercentage must be at least weakThresholdPercentage';
  }
  return null;
}

const improvementOverrides = {
  weakThresholdPercentage: z.number().gt(0).max(100),
  criticalThresholdPercentage: z.number().gt(0).max(100),
  targetScorePercentage: z.number().gt(0).max(100),
  refreshAfterPracticeTests: z.int().min(1).max(50),
  minimumPracticeQuestions: z.int().min(1).max(100),
  maxMaterialsPerTopic: z.int().min(1).max(10),
  minimumReadSeconds: z.int().min(0).max(3600),
};

export const IMPROVEMENT_PLAN_CONFIG_SETTING = {
  key: 'improvement-plan.config',
  schema: z
    .strictObject({
      ...improvementOverrides,
      byLevel: z.record(z.uuid(), z.strictObject(improvementOverrides).partial()).optional(),
    })
    .partial()
    .superRefine((value, context) => {
      const { byLevel, ...own } = value;
      const base = { ...DEFAULT_IMPROVEMENT_PLAN_CONFIG, ...own };
      const baseIssue = improvementConfigIssue(base);
      if (baseIssue) context.addIssue({ code: 'custom', message: baseIssue });
      for (const [levelId, override] of Object.entries(byLevel ?? {})) {
        const issue = improvementConfigIssue({ ...base, ...override });
        if (issue) context.addIssue({ code: 'custom', path: ['byLevel', levelId], message: issue });
      }
    }),
} as const;

/**
 * Certificate eligibility rules (docs/certificates-api.md). Read when a published result is
 * evaluated for certificates; a change applies to results evaluated afterwards, never to
 * certificates already issued. Winner/merit are Level 3 (the final level) only.
 */
export const certificateRulesSchema = z
  .object({
    /** Levels (`LEVEL_1`…) whose published results earn a participation certificate. */
    participationLevels: z.array(z.string().regex(/^[A-Z0-9_]{1,40}$/)).max(10),
    /** Overall rank up to which a Level 3 result is a winner. */
    winnerMaxRank: z.number().int().min(1).max(1_000),
    /** Overall rank up to which a (non-winner) Level 3 result earns merit... */
    meritMaxRank: z.number().int().min(1).max(100_000),
    /** ...or the percentile from which it does (null: rank only). */
    meritMinPercentile: z.number().min(0).max(100).nullable(),
  })
  .strict();
export type CertificateRules = z.infer<typeof certificateRulesSchema>;

export const CERTIFICATE_RULES_SETTING = {
  key: 'certificates.rules',
  schema: certificateRulesSchema,
} as const;

export const DEFAULT_CERTIFICATE_RULES: CertificateRules = {
  participationLevels: ['LEVEL_1', 'LEVEL_2', 'LEVEL_3'],
  winnerMaxRank: 3,
  meritMaxRank: 10,
  meritMinPercentile: 90,
};

/**
 * Leaderboard privacy (docs/leaderboard-api.md): whether students see other students' full
 * names or masked ones (`Te*** Pa***`), and whether the school is shown. Applied by the server
 * on every read; a change takes effect on the next read. Default: masked names, school shown.
 */
export const LEADERBOARD_PRIVACY_SETTING = {
  key: 'leaderboard.privacy',
  schema: z
    .object({
      displayNameMode: z.enum(['FULL', 'MASKED']),
      showSchool: z.boolean(),
    })
    .strict(),
} as const;
export type LeaderboardPrivacy = z.infer<typeof LEADERBOARD_PRIVACY_SETTING.schema>;
export const DEFAULT_LEADERBOARD_PRIVACY: LeaderboardPrivacy = {
  displayNameMode: 'MASKED',
  showSchool: true,
};

export const KNOWN_SETTINGS: ReadonlyMap<string, ZodType> = new Map<string, ZodType>([
  [REGISTRATION_FEE_SETTING.key, REGISTRATION_FEE_SETTING.schema],
  [PRACTICE_DAILY_LIMIT_SETTING.key, PRACTICE_DAILY_LIMIT_SETTING.schema],
  [PRACTICE_VISITOR_DAILY_LIMIT_SETTING.key, PRACTICE_VISITOR_DAILY_LIMIT_SETTING.schema],
  [PRACTICE_ANALYTICS_MIN_QUESTIONS_SETTING.key, PRACTICE_ANALYTICS_MIN_QUESTIONS_SETTING.schema],
  [SESSION_POLICY_SETTING.key, SESSION_POLICY_SETTING.schema],
  [EXAM_SYSTEM_REQUIREMENTS_SETTING.key, EXAM_SYSTEM_REQUIREMENTS_SETTING.schema],
  [EXAM_RESUME_POLICY_SETTING.key, EXAM_RESUME_POLICY_SETTING.schema],
  [EXAM_PROCTORING_POLICY_SETTING.key, EXAM_PROCTORING_POLICY_SETTING.schema],
  [RESULT_DOWNLOAD_SETTING.key, RESULT_DOWNLOAD_SETTING.schema],
  [SUPPORT_SCHOOL_ADMIN_ACCESS_SETTING.key, SUPPORT_SCHOOL_ADMIN_ACCESS_SETTING.schema],
  [EXAM_CONCURRENT_SESSION_POLICY_SETTING.key, EXAM_CONCURRENT_SESSION_POLICY_SETTING.schema],
  [IMPROVEMENT_PLAN_CONFIG_SETTING.key, IMPROVEMENT_PLAN_CONFIG_SETTING.schema],
  [CERTIFICATE_RULES_SETTING.key, CERTIFICATE_RULES_SETTING.schema],
  [LEADERBOARD_PRIVACY_SETTING.key, LEADERBOARD_PRIVACY_SETTING.schema],
  [EXAM_IDENTITY_VERIFICATION_SETTING.key, EXAM_IDENTITY_VERIFICATION_SETTING.schema],
  [EXAM_WEBCAM_MONITORING_SETTING.key, EXAM_WEBCAM_MONITORING_SETTING.schema],
  [PROCTORING_RETENTION_SETTING.key, PROCTORING_RETENTION_SETTING.schema],
]);
