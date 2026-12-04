import type { AppModule } from '../module.types.js';

import { adminDashboardController } from './admin-dashboard.controller.js';

/** Portal Admin operations dashboard: `/api/v1/admin/dashboard` (read-only aggregates). */
export const adminDashboardModule: AppModule = {
  name: 'admin-dashboard',
  prefix: '/admin/dashboard',
  routes: adminDashboardController,
};

export { PAYMENT_STATUS_GROUPS, summarizePayments } from './admin-dashboard.service.js';
// Shared with the School Admin dashboard so both count days, weeks and payment groups alike.
export {
  PAYMENT_GROUPS,
  type PaymentGroup,
  paymentsSummarySchema,
  reportingPeriodSchema,
} from './admin-dashboard.schemas.js';
export {
  currentPeriods,
  daysInPeriod,
  MAX_PERIOD_DAYS,
  type ReportingPeriod,
  resolvePeriod,
} from './reporting-period.js';
