import type { AppModule } from '../module.types.js';

import { adminDashboardController } from './admin-dashboard.controller.js';

/** Portal Admin operations dashboard: `/api/v1/admin/dashboard` (read-only aggregates). */
export const adminDashboardModule: AppModule = {
  name: 'admin-dashboard',
  prefix: '/admin/dashboard',
  routes: adminDashboardController,
};

export { PAYMENT_STATUS_GROUPS } from './admin-dashboard.service.js';
