/**
 * Permission codes of Organization Admin payment management. `payments:read` and `reports:read`
 * are granted to every admin role, so the Organization Admin role check in the controllers is
 * what keeps Portal and School Admins out. `payments:refund` and `payments:reconcile` (migration
 * 202612090002) are Organization Admin only.
 */
export const AdminPaymentsPermissions = {
  READ: 'payments:read',
  REFUND: 'payments:refund',
  RECONCILE: 'payments:reconcile',
  READ_REPORTS: 'reports:read',
} as const;
