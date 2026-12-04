import type { AppModule } from '../module.types.js';

import { organizationRevenueController } from './organization-revenue.controller.js';

/** Organization Admin revenue dashboard: `/api/v1/organization-admin/revenue` (read-only). */
export const organizationRevenueModule: AppModule = {
  name: 'organization-revenue',
  prefix: '/organization-admin/revenue',
  routes: organizationRevenueController,
};

// Shared with financial reports (ADR 0018) so reports and the dashboard agree for the same filters.
export { OrganizationRevenuePermissions } from './organization-revenue.permissions.js';
export {
  OrganizationRevenueRepository,
  type RevenueScope,
  type Window as RevenueWindow,
} from './organization-revenue.repository.js';
export {
  addMoney,
  defaultPeriod as defaultRevenuePeriod,
  money,
  PAYMENT_PURPOSES,
  PAYMENT_STATUSES,
  type PaymentStatus,
  PURPOSE_FILTERS,
  type PurposeFilter,
  type StatusGroup,
  statusGroup,
  subtractMoney,
  unavailable,
  UNAVAILABLE_REASONS,
  type UnavailableReason,
} from './organization-revenue.rules.js';
export { FALLBACK_CURRENCY } from './organization-revenue.service.js';
