import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * Who sees what (usability only: the backend authorizes every call, decides what is published
 * and audits every rule change, calculation and publication).
 */
export const STUDENT_LEADERBOARD_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['results:read'],
};

const CENTRAL_ADMINS = [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN];

/** Look at rules and calculation status. */
export const LEADERBOARD_ADMIN_READ: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['results:read'],
};

/** Save rules, calculate and publish. */
export const LEADERBOARD_ADMIN_MANAGE: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['results:read', 'results:publish'],
};
