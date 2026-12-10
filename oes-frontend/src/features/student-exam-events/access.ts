import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

export const STUDENT_EXAM_EVENT_PATHS = {
  list: '/app/student/exam-events',
  detailPattern: '/app/student/exam-events/:eventId',
  detail: (id: string) => `/app/student/exam-events/${encodeURIComponent(id)}`,
} as const;

/** Students view the events of their own category. Usability only: the backend decides. */
export const STUDENT_EXAM_EVENTS_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['exams:read'],
};

/** Choosing a slot needs `exam-slots:select`. */
export const STUDENT_SLOT_SELECT: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['exams:read', 'exam-slots:select'],
};
