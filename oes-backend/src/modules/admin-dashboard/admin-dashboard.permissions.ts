/**
 * Permission codes used by the Portal Admin dashboard. `portal-admin-dashboard:view` already
 * exists (OES-35, migration 202612020005 / 202612020007); no new grant is needed.
 */
export const AdminDashboardPermissions = {
  VIEW: 'portal-admin-dashboard:view',
} as const;
