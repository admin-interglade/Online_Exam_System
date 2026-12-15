import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

export const SUPPORT_PATHS = {
  search: '/app/admin/support',
  timeline: (attemptId: string) => `/app/admin/support/attempts/${encodeURIComponent(attemptId)}`,
  timelinePattern: '/app/admin/support/attempts/:attemptId',
} as const;

/**
 * Looking up a student's attempts and timelines: users with `support:read`. A school admin only
 * gets the permission when the organization has approved it, and the server limits them to their
 * own school. This is usability only: the backend authorizes every call.
 */
export const SUPPORT_READ: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN, ROLES.SCHOOL_ADMIN],
  allPermissions: ['support:read'],
};
