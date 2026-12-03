/**
 * Permission used by every school management route. `schools:manage` already exists (OES-1
 * matrix, migration 202612020007) for Portal Admins and Organization Admins; no new grant.
 */
export const SchoolManagementPermissions = {
  MANAGE: 'schools:manage',
} as const;
