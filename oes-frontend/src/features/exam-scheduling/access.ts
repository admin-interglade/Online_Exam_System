import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

export const EXAM_SCHEDULING_PATHS = {
  list: '/app/exam-scheduling',
  create: '/app/exam-scheduling/new',
  detailPattern: '/app/exam-scheduling/:eventId',
  detail: (id: string, tab?: 'slots' | 'assignments' | 'history') =>
    `/app/exam-scheduling/${encodeURIComponent(id)}${tab ? `?tab=${tab}` : ''}`,
  editPattern: '/app/exam-scheduling/:eventId/edit',
  edit: (id: string) => `/app/exam-scheduling/${encodeURIComponent(id)}/edit`,
  assignPattern: '/app/exam-scheduling/:eventId/assign',
  assign: (id: string) => `/app/exam-scheduling/${encodeURIComponent(id)}/assign`,
} as const;

/** Central admins and school admins read events (schools only the non-draft ones). */
export const EXAM_SCHEDULING_READ: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN, ROLES.SCHOOL_ADMIN],
  allPermissions: ['exams:read'],
};

/** Create, edit, schedule, reschedule, cancel, slots and moving students: central admins. */
export const EXAM_SCHEDULING_MANAGE: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['exams:read', 'exams:manage'],
};

/** Assigning students: central admins and school admins (a school only its own students). */
export const EXAM_SCHEDULING_ASSIGN: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN, ROLES.SCHOOL_ADMIN],
  allPermissions: ['exams:read', 'exam-slots:assign'],
};
