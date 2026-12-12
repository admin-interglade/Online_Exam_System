import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

export const LEVEL_ELIGIBILITY_PATHS = {
  pattern: '/app/admin/exams/:examId/eligibility',
  eligibility: (examId: string) => `/app/admin/exams/${encodeURIComponent(examId)}/eligibility`,
} as const;

const CENTRAL_ADMINS = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];

/** Looking at who is eligible: central admins with `exams:read`. */
export const LEVEL_ELIGIBILITY_READ: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['exams:read'],
};

/**
 * Granting, revoking and syncing need `exams:manage`. Usability only: the backend authorizes
 * every call.
 */
export const LEVEL_ELIGIBILITY_MANAGE: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['exams:read', 'exams:manage'],
};
