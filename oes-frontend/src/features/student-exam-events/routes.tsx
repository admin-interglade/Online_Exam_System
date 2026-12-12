import { CalendarDays } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { STUDENT_EXAM_EVENT_PATHS, STUDENT_EXAM_EVENTS_ACCESS } from './access';

/**
 * The student's exam schedule: the events of their category with their registration state, and
 * a page to choose a slot when the event lets students select. Route guards are for usability;
 * the backend enforces eligibility, the deadline and capacity.
 */
export const studentExamEventsModule: FeatureModule = {
  id: 'student-exam-events',
  routes: [
    {
      element: <RequireAccess requirement={STUDENT_EXAM_EVENTS_ACCESS} />,
      children: [
        {
          path: STUDENT_EXAM_EVENT_PATHS.list,
          handle: { title: 'Exam schedule', breadcrumb: 'Exam schedule' },
          lazy: async () => ({
            Component: (await import('./pages/StudentEventsPage')).StudentEventsPage,
          }),
        },
        {
          path: STUDENT_EXAM_EVENT_PATHS.detailPattern,
          handle: { title: 'Exam event', breadcrumb: 'Exam event' },
          lazy: async () => ({
            Component: (await import('./pages/StudentEventPage')).StudentEventPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'student-exam-events',
      label: 'Exam schedule',
      to: STUDENT_EXAM_EVENT_PATHS.list,
      icon: CalendarDays,
      access: STUDENT_EXAM_EVENTS_ACCESS,
      order: 13,
    },
  ],
};
