import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * Students with `engagement:use` (docs/engagement-campaigns-api.md, decision 1). Usability only:
 * the backend always acts on the signed-in student and no student id is ever sent.
 */
export const ENGAGEMENT_USE: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['engagement:use'],
};
