import { Users } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { SCHOOL_STUDENT_PATHS } from './paths';

/**
 * School student registration and management for School Admins (`students:read` +
 * `students:manage`, school-scoped). Usability only: the backend authorizes every call and
 * takes the school from the session (ADR 0013).
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.SCHOOL_ADMIN],
  allPermissions: ['students:read', 'students:manage'],
};

export const schoolStudentsModule: FeatureModule = {
  id: 'school-students',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: SCHOOL_STUDENT_PATHS.list,
          handle: { title: 'Students', breadcrumb: 'Students' },
          lazy: async () => ({
            Component: (await import('./pages/SchoolStudentListPage')).SchoolStudentListPage,
          }),
        },
        {
          path: SCHOOL_STUDENT_PATHS.register,
          handle: { title: 'Register a student', breadcrumb: 'Register' },
          lazy: async () => ({
            Component: (await import('./pages/RegisterSchoolStudentPage'))
              .RegisterSchoolStudentPage,
          }),
        },
        {
          path: SCHOOL_STUDENT_PATHS.detailPattern,
          handle: { title: 'Student', breadcrumb: 'Student' },
          lazy: async () => ({
            Component: (await import('./pages/SchoolStudentDetailsPage')).SchoolStudentDetailsPage,
          }),
        },
        {
          path: SCHOOL_STUDENT_PATHS.editPattern,
          handle: { title: 'Edit student', breadcrumb: 'Edit' },
          lazy: async () => ({
            Component: (await import('./pages/EditSchoolStudentPage')).EditSchoolStudentPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'school-students',
      label: 'Students',
      to: SCHOOL_STUDENT_PATHS.list,
      icon: Users,
      access: ACCESS,
      order: 22,
    },
  ],
};
