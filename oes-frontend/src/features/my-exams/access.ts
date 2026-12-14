import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * The student's own exams: STUDENT with `exams:read`, the permission the My Exams API checks.
 * Usability only: the backend checks the role and scopes every row to the session.
 */
export const MY_EXAMS_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['exams:read'],
};
