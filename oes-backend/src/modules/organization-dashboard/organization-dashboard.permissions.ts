import { ROLES } from '../../common/constants/roles.js';

/**
 * Access to the Organization Admin dashboard. `organization-admin-dashboard:view` already exists
 * (OES-35) and is granted to ORGANIZATION_ADMIN only; the role is required as well, so a future
 * grant of the permission to another role does not open organization-wide figures by accident.
 */
export const ORGANIZATION_DASHBOARD_ACCESS = {
  anyRole: [ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['organization-admin-dashboard:view'],
} as const;
