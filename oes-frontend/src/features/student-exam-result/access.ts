import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * A student's own result: STUDENT with `attempts:take`, the permission the result API checks.
 * Usability only: the backend checks the role, attempt ownership and publication on every call.
 */
export const STUDENT_EXAM_RESULT_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['attempts:take'],
};

/** The re-attempt page reads exam eligibility: `exams:read`, like the exam details page. */
export const STUDENT_REATTEMPT_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['exams:read'],
};
