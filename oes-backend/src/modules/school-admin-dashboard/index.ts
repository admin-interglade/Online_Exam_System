import type { AppModule } from '../module.types.js';

import { schoolAdminDashboardController } from './school-admin-dashboard.controller.js';

/** School Admin dashboard: `/api/v1/school-admin/dashboard` (read-only, one school). */
export const schoolAdminDashboardModule: AppModule = {
  name: 'school-admin-dashboard',
  prefix: '/school-admin/dashboard',
  routes: schoolAdminDashboardController,
};

// Shared with the Organization Admin dashboard so both apply the same period, rate and ranking
// rules.
export {
  DEFAULT_PERIOD_DAYS,
  defaultPeriod,
  MIN_RANKING_RESULTS,
  rate,
  resolveSchoolPeriod as resolveDashboardPeriod,
  toPercentage,
} from './school-admin-dashboard.rules.js';
