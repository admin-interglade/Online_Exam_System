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
  DEFAULT_PRACTICE_ANALYTICS_MIN_QUESTIONS,
  DEFAULT_PRACTICE_DAILY_LIMIT,
  DEFAULT_PRACTICE_VISITOR_DAILY_LIMIT,
  EXAM_SYSTEM_REQUIREMENTS_SETTING,
  KNOWN_SETTINGS,
  PRACTICE_ANALYTICS_MIN_QUESTIONS_SETTING,
  PRACTICE_DAILY_LIMIT_SETTING,
  PRACTICE_VISITOR_DAILY_LIMIT_SETTING,
  type PracticeDailyLimitSetting,
  REGISTRATION_FEE_SETTING,
  type RegistrationFeeSetting,
  SESSION_POLICY_SETTING,
  type SessionPolicySetting,
  type SystemRequirementsOverride,
} from './known-settings.js';
export { NOTIFICATION_TEMPLATES, SETTING_KEYS, templateKey } from './setting-catalog.js';
export { SystemSettingsPermissions } from './system-settings.permissions.js';
export { SystemSettingsRepository } from './system-settings.repository.js';
export { DbTenantSettingsProvider, effectiveValue } from './system-settings.service.js';
