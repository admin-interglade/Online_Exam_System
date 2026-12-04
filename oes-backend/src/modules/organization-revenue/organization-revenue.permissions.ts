/**
 * Permission codes used by the revenue dashboard. Both already exist (migration 202612020007):
 * `organization-admin-dashboard:view` is granted to Organization Admins only, and `payments:read`
 * to every role, so the role check in the controller is what keeps School Admins out.
 */
export const OrganizationRevenuePermissions = {
  VIEW_DASHBOARD: 'organization-admin-dashboard:view',
  READ_PAYMENTS: 'payments:read',
} as const;
