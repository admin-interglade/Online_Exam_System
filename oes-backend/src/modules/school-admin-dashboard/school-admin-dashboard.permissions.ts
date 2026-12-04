/**
 * Permission codes used by the School Admin dashboard. `school-admin-dashboard:view` already
 * exists (OES-35, migration 202612020005 / 202612020007) and is granted to SCHOOL_ADMIN only;
 * no new grant is needed.
 */
export const SchoolAdminDashboardPermissions = {
  VIEW: 'school-admin-dashboard:view',
} as const;
