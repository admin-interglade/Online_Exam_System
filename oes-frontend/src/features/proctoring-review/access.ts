import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

export const PROCTORING_REVIEW_PATHS = {
  queue: '/app/proctoring/review',
  attemptPattern: '/app/proctoring/review/:attemptId',
  attempt: (attemptId: string) => `/app/proctoring/review/${encodeURIComponent(attemptId)}`,
} as const;

/** Reading the queue and an attempt's integrity: `proctoring:read` (backend matrix). */
export const PROCTORING_REVIEW_READ: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN, ROLES.SCHOOL_ADMIN],
  allPermissions: ['proctoring:read'],
};

/**
 * Letting a paused attempt continue is a proctoring action, like a forced submission
 * (`attempts:force-submit`). Usability only: the backend authorizes every call.
 */
export const PROCTORING_REVIEW_ACT: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['proctoring:read', 'attempts:force-submit'],
};
