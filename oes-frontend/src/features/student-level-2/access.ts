import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

export const STUDENT_LEVEL_PATHS = {
  /** The Level 2 invitation page; the page component takes the level, so Level 3 can reuse it. */
  level2: '/app/student/level-2',
} as const;

/** Students open their invitation with `exams:read`. Usability only: the backend decides. */
export const STUDENT_LEVEL_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['exams:read'],
};
