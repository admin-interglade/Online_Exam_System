import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

export const LEVEL_3_RESULTS_PATHS = {
  pattern: '/app/admin/exams/:examId/level-3/results',
  admin: (examId: string) => `/app/admin/exams/${encodeURIComponent(examId)}/level-3/results`,
  /** The student's Level 3 result and leaderboard. */
  studentResult: '/app/student/level-3/result',
  studentLeaderboard: '/app/student/level-3/leaderboard',
  leaderboardFor: (examId: string) =>
    `/app/student/level-3/leaderboard?examId=${encodeURIComponent(examId)}`,
  /** Public: anyone can check a certificate number. */
  verifyPattern: '/certificates/verify/:certificateNumber',
  verify: (certificateNumber: string) =>
    `/certificates/verify/${encodeURIComponent(certificateNumber)}`,
} as const;

const CENTRAL_ADMINS = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];

/** Looking at attendance, results and rankings: central admins with `exams:read`. */
export const LEVEL_3_RESULTS_READ: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['exams:read'],
};

/** Every change needs `exams:manage`. Usability only: the backend authorizes every call. */
export const LEVEL_3_RESULTS_MANAGE: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['exams:read', 'exams:manage'],
};

/**
 * Correcting finalized attendance or results needs the separate `level3:correct` permission.
 * The button is hidden without it; the backend still decides.
 */
export const LEVEL_3_RESULTS_CORRECT: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['exams:read', 'exams:manage', 'level3:correct'],
};

export const STUDENT_LEVEL_3_RESULTS_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['exams:read'],
};
