import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * Backend matrix: `reattempt-rules:read` (Portal Admin; Organization Admin may read) and
 * `reattempt-rules:manage` (Portal Admin). Usability only: the backend authorizes every call.
 */
export const REATTEMPT_RULES_READ: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['reattempt-rules:read'],
};

export const REATTEMPT_RULES_MANAGE: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN],
  allPermissions: ['reattempt-rules:read', 'reattempt-rules:manage'],
};
