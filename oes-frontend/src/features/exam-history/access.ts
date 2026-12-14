import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * The student's own Level 1 attempt history (read-only). Usability only: the backend returns
 * only the session student's attempts.
 */
export const EXAM_HISTORY_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['reattempt:use'],
};
