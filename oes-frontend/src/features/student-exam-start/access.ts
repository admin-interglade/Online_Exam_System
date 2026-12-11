import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/** Students open the exam page with `exams:read`. Usability only: the backend decides. */
export const STUDENT_EXAM_START_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['exams:read'],
};

/** Recording the consent and starting need `attempts:take`. The server checks it again. */
export const STUDENT_EXAM_START_ACTION: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['exams:read', 'attempts:take'],
};
