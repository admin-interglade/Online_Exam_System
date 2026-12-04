/**
 * Permission codes used by financial reports. All exist already (migration 202612020007):
 * `organization-admin-dashboard:view` is granted to Organization Admins only; `payments:read`
 * and `reports:read` are wider, so the role check in the controller keeps everyone else out.
 */
export const FinancialReportsPermissions = {
  VIEW_DASHBOARD: 'organization-admin-dashboard:view',
  READ_PAYMENTS: 'payments:read',
  READ_REPORTS: 'reports:read',
} as const;
