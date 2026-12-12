import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

export const EXAM_EVALUATION_PATHS = {
  pattern: '/app/admin/exams/:examId/evaluation',
  evaluation: (examId: string) => `/app/admin/exams/${encodeURIComponent(examId)}/evaluation`,
} as const;

const CENTRAL_ADMINS = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];

/** Looking at the evaluation: central admins with `results:read`. */
export const EXAM_EVALUATION_READ: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['results:read'],
};

/**
 * Running rankings, retrying jobs, publishing and re-evaluating need `results:publish`.
 * Usability only: the backend authorizes every call.
 */
export const EXAM_EVALUATION_MANAGE: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['results:read', 'results:publish'],
};
