import type { AppModule } from '../module.types.js';

import { schoolAdminDashboardController } from './school-admin-dashboard.controller.js';

/** School Admin dashboard: `/api/v1/school-admin/dashboard` (read-only, one school). */
export const schoolAdminDashboardModule: AppModule = {
  name: 'school-admin-dashboard',
  prefix: '/school-admin/dashboard',
  routes: schoolAdminDashboardController,
};
