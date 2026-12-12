import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/** Taking an exam needs `attempts:take`. Usability only: the backend checks it on every call. */
export const STUDENT_EXAM_RUNNER_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['attempts:take'],
};
