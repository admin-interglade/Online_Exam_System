import type { AppModule } from '../module.types.js';

import { systemSettingsController } from './system-settings.controller.js';

/** Public surface of the system-settings module: `/api/v1/system-settings/*`. */
export const systemSettingsModule: AppModule = {
  name: 'system-settings',
  prefix: '/system-settings',
  routes: systemSettingsController,
};

export {
  DEFAULT_PRACTICE_DAILY_LIMIT,
  KNOWN_SETTINGS,
  PRACTICE_DAILY_LIMIT_SETTING,
  type PracticeDailyLimitSetting,
  REGISTRATION_FEE_SETTING,
  type RegistrationFeeSetting,
} from './known-settings.js';
export { SystemSettingsPermissions } from './system-settings.permissions.js';
export { DbTenantSettingsProvider, effectiveValue } from './system-settings.service.js';
