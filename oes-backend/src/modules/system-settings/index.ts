import type { AppModule } from '../module.types.js';

import { configurationController, maintenanceController } from './configuration.controller.js';
import { systemSettingsController } from './system-settings.controller.js';

/** Public surface of the system-settings module: `/api/v1/system-settings/*`. */
export const systemSettingsModule: AppModule = {
  name: 'system-settings',
  prefix: '/system-settings',
  routes: systemSettingsController,
};

/** Managed configuration (ADR 0011): `/api/v1/admin/settings/*`. */
export const configurationModule: AppModule = {
  name: 'configuration',
  prefix: '/admin/settings',
  routes: configurationController,
};

/** Public maintenance information: `/api/v1/maintenance/*`. */
export const maintenanceModule: AppModule = {
  name: 'maintenance',
  prefix: '/maintenance',
  routes: maintenanceController,
};

export { ConfigurationService } from './configuration.service.js';
export {
<<<<<<< Updated upstream
  CERTIFICATE_RULES_SETTING,
  type CertificateRules,
  certificateRulesSchema,
  CONCURRENT_SESSION_POLICIES,
  type ConcurrentSessionPolicy,
  concurrentSessionPolicySchema,
  DEFAULT_CERTIFICATE_RULES,
  DEFAULT_CONCURRENT_SESSION_POLICY,
  DEFAULT_IMPROVEMENT_PLAN_CONFIG,
  DEFAULT_LEADERBOARD_PRIVACY,
=======
  AUDIO_MONITORING_MODES,
>>>>>>> Stashed changes
  DEFAULT_PRACTICE_ANALYTICS_MIN_QUESTIONS,
  DEFAULT_PRACTICE_DAILY_LIMIT,
  DEFAULT_PRACTICE_VISITOR_DAILY_LIMIT,
  DEFAULT_PROCTORING_POLICY,
<<<<<<< Updated upstream
  DEFAULT_RESULT_DOWNLOAD_ENABLED,
  DEFAULT_RESUME_POLICY,
  DEFAULT_SCORING_CONFIG,
  EXAM_CONCURRENT_SESSION_POLICY_SETTING,
  EXAM_PROCTORING_POLICY_SETTING,
  EXAM_RESUME_POLICY_SETTING,
  EXAM_SYSTEM_REQUIREMENTS_SETTING,
  IMPROVEMENT_PLAN_CONFIG_SETTING,
  improvementConfigIssue,
  type ImprovementPlanConfig,
=======
  DEFAULT_PROCTORING_RETENTION,
  DEFAULT_RESUME_POLICY,
  DEFAULT_SCORING_CONFIG,
  EXAM_IDENTITY_VERIFICATION_SETTING,
  EXAM_PROCTORING_POLICY_SETTING,
  EXAM_RESUME_POLICY_SETTING,
  EXAM_SYSTEM_REQUIREMENTS_SETTING,
  EXAM_WEBCAM_MONITORING_SETTING,
  ID_CARD_REQUIREMENTS,
  IDENTITY_OUTCOME_POLICIES,
  type IdentityVerificationOverride,
>>>>>>> Stashed changes
  KNOWN_SETTINGS,
  LEADERBOARD_PRIVACY_SETTING,
  type LeaderboardPrivacy,
  MULTIPLE_CHOICE_STRATEGIES,
  PRACTICE_ANALYTICS_MIN_QUESTIONS_SETTING,
  PRACTICE_DAILY_LIMIT_SETTING,
  PRACTICE_VISITOR_DAILY_LIMIT_SETTING,
  type PracticeDailyLimitSetting,
  PROCTORING_ACTIONS,
  PROCTORING_RETENTION_SETTING,
  type ProctoringPolicy,
  proctoringPolicySchema,
  type ProctoringRetentionOverride,
  REGISTRATION_FEE_SETTING,
  type RegistrationFeeSetting,
  RESULT_DOWNLOAD_SETTING,
  type ResumePolicy,
  resumePolicySchema,
  type ScoringConfig,
  scoringConfigSchema,
  SESSION_POLICY_SETTING,
  type SessionPolicySetting,
  type SystemRequirementsOverride,
  TIE_BREAKERS,
  type WebcamMonitoringOverride,
} from './known-settings.js';
export { NOTIFICATION_TEMPLATES, SETTING_KEYS, templateKey } from './setting-catalog.js';
export { SystemSettingsPermissions } from './system-settings.permissions.js';
export { SystemSettingsRepository } from './system-settings.repository.js';
export { DbTenantSettingsProvider, effectiveValue } from './system-settings.service.js';
export {
  actionRank,
  INITIAL_INTEGRITY_SCORE,
  MAX_RULE_COUNT,
  RULE_EVENT_TYPES,
  type RuleEventType,
  VIOLATION_RULE_ACTIONS,
  VIOLATION_RULE_METRICS,
  type ViolationRuleAction,
  type ViolationRuleEvent,
  type ViolationRuleMetric,
  type ViolationRules,
  violationRulesSchema,
  type ViolationThreshold,
} from './violation-rules.js';
