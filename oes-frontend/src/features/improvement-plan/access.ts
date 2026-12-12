import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * The improvement plan is for students with `improvement-plan:view`. Usability only: the backend
 * returns a student's own plan and answers 404 for anything else.
 */
export const IMPROVEMENT_PLAN_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['improvement-plan:view'],
};
