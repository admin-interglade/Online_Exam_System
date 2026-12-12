import { CalendarClock } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import {
  EXAM_SCHEDULING_ASSIGN,
  EXAM_SCHEDULING_MANAGE,
  EXAM_SCHEDULING_PATHS,
  EXAM_SCHEDULING_READ,
} from './access';

/**
 * Exam scheduling for admins: the event dashboard, the create and edit form, the details page
 * (slots, assignments, history, reschedule, cancel) and the student assignment screen. Route
 * guards are for usability; the backend authorizes every call and scopes schools to their own
 * students.
 */
export const examSchedulingModule: FeatureModule = {
  id: 'exam-scheduling',
  routes: [
    {
      element: <RequireAccess requirement={EXAM_SCHEDULING_READ} />,
      children: [
        {
          path: EXAM_SCHEDULING_PATHS.list,
          handle: { title: 'Exam scheduling', breadcrumb: 'Exam scheduling' },
          lazy: async () => ({
            Component: (await import('./pages/EventListPage')).EventListPage,
          }),
        },
        {
          path: EXAM_SCHEDULING_PATHS.detailPattern,
          handle: { title: 'Exam event', breadcrumb: 'Exam event' },
          lazy: async () => ({
            Component: (await import('./pages/EventDetailsPage')).EventDetailsPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={EXAM_SCHEDULING_MANAGE} />,
      children: [
        {
          path: EXAM_SCHEDULING_PATHS.create,
          handle: { title: 'Create exam event', breadcrumb: 'Create' },
          lazy: async () => ({
            Component: (await import('./pages/EventFormPage')).EventFormPage,
          }),
        },
        {
          path: EXAM_SCHEDULING_PATHS.editPattern,
          handle: { title: 'Edit exam event', breadcrumb: 'Edit' },
          lazy: async () => ({
            Component: (await import('./pages/EventFormPage')).EventFormPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={EXAM_SCHEDULING_ASSIGN} />,
      children: [
        {
          path: EXAM_SCHEDULING_PATHS.assignPattern,
          handle: { title: 'Assign students', breadcrumb: 'Assign students' },
          lazy: async () => ({
            Component: (await import('./pages/AssignStudentsPage')).AssignStudentsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'exam-scheduling',
      label: 'Exam scheduling',
      to: EXAM_SCHEDULING_PATHS.list,
      icon: CalendarClock,
      access: EXAM_SCHEDULING_READ,
      order: 23.8,
    },
  ],
};
