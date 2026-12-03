import { GraduationCap } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { STUDENT_PATHS } from './paths';

/**
 * Central student management for organization-level admins (Portal Admin, Organization Admin)
 * holding `students:manage`. Usability only: the backend authorizes every call (ADR 0010) and
 * refuses school-scoped admins.
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['students:read', 'students:manage'],
};

export const studentsModule: FeatureModule = {
  id: 'students',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: STUDENT_PATHS.list,
          handle: { title: 'Students', breadcrumb: 'Students' },
          lazy: async () => ({
            Component: (await import('./pages/StudentListPage')).StudentListPage,
          }),
        },
        {
          path: STUDENT_PATHS.merge,
          handle: { title: 'Merge duplicate accounts', breadcrumb: 'Merge' },
          lazy: async () => ({
            Component: (await import('./pages/MergeStudentsPage')).MergeStudentsPage,
          }),
        },
        {
          path: STUDENT_PATHS.changeRequests,
          handle: { title: 'Profile change requests', breadcrumb: 'Change requests' },
          lazy: async () => ({
            Component: (await import('./pages/ChangeRequestsPage')).ChangeRequestsPage,
          }),
        },
        {
          path: STUDENT_PATHS.detailPattern,
          handle: { title: 'Student', breadcrumb: 'Student' },
          lazy: async () => ({
            Component: (await import('./pages/StudentDetailsPage')).StudentDetailsPage,
          }),
        },
        {
          path: STUDENT_PATHS.editPattern,
          handle: { title: 'Edit student', breadcrumb: 'Edit' },
          lazy: async () => ({
            Component: (await import('./pages/EditStudentPage')).EditStudentPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'students',
      label: 'Students',
      to: STUDENT_PATHS.list,
      icon: GraduationCap,
      access: ACCESS,
      order: 22,
    },
  ],
};
