import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

export const LEVEL_3_PATHS = {
  pattern: '/app/admin/exams/:examId/level-3',
  admin: (examId: string) => `/app/admin/exams/${encodeURIComponent(examId)}/level-3`,
  /** The student's Level 3 page. */
  student: '/app/student/level-3',
  /** Public: venue staff scan the QR code on an admit card. */
  verifyPattern: '/admit-card/verify/:token',
  verify: (token: string) => `/admit-card/verify/${encodeURIComponent(token)}`,
} as const;

const CENTRAL_ADMINS = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];

/** Looking at the shortlist, venues, allocations and cards: central admins with `exams:read`. */
export const LEVEL_3_READ: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['exams:read'],
};

/** Every change needs `exams:manage`. Usability only: the backend authorizes every call. */
export const LEVEL_3_MANAGE: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['exams:read', 'exams:manage'],
};

/** Students open their Level 3 page with `exams:read`. */
export const STUDENT_LEVEL_3_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['exams:read'],
};
