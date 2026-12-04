import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

export const PAYMENT_MANAGEMENT_PATHS = {
  list: '/app/payments/manage',
  detailPattern: '/app/payments/manage/:paymentId',
  detail: (paymentId: string) => `/app/payments/manage/${encodeURIComponent(paymentId)}`,
  revenue: '/app/reports/revenue',
} as const;

/**
 * From the backend matrix: `payments:read` (view), `payments:refund` (Organization Admin only),
 * `reports:read` (revenue). The pages are for the Organization Admin. Usability only: the
 * backend authorizes every call and checks refund permission explicitly.
 */
export const PAYMENT_MANAGEMENT_ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['payments:read'],
};

export const REFUND_ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['payments:read', 'payments:refund'],
};

export const REVENUE_REPORT_ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['reports:read'],
};
