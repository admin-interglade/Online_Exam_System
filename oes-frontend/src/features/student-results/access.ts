import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * Results are a student's own: STUDENT with `results:read`. Usability only: the backend returns
 * only the signed-in student's attempts and answers every scorecard and review request itself.
 */
export const STUDENT_RESULTS_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['results:read'],
};
