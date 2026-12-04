import type { AppModule } from '../module.types.js';

import { organizationDashboardController } from './organization-dashboard.controller.js';

/**
 * Organization Admin dashboard: `/api/v1/organization-admin/dashboard/*` and the school
 * drill-down `/api/v1/organization-admin/schools/:schoolId/dashboard` (read-only, ADR 0015).
 */
export const organizationDashboardModule: AppModule = {
  name: 'organization-dashboard',
  prefix: '/organization-admin',
  routes: organizationDashboardController,
};

// Shared with School Performance analytics (ADR 0019) so both apply the same scope and thresholds.
export { ORGANIZATION_DASHBOARD_ACCESS } from './organization-dashboard.permissions.js';
export {
  MIN_PARTICIPATION_REGISTRATIONS,
  type OrganizationScope,
  requireOrganizationScope,
} from './organization-dashboard.rules.js';
