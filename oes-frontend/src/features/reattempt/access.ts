import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * The re-attempt page is for students with `reattempt:use`. Usability only: the backend always
 * uses the session's student and decides eligibility again when registering.
 */
export const REATTEMPT_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['reattempt:use'],
};
