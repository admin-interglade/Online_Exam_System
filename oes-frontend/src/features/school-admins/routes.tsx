import { UserCog } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { type AccessRequirement } from '@/types/auth';

import { SCHOOL_ADMIN_PATHS } from './paths';

/**
 * `schools:manage` (Portal Admin, Organization Admin) from the backend permission matrix.
 * Usability only: the backend authorizes every call (oes-backend ADR 0009).
 */
const ACCESS: AccessRequirement = { allPermissions: ['schools:manage'] };

const formPage = async () => ({
  Component: (await import('./pages/SchoolAdminFormPage')).SchoolAdminFormPage,
});

export const schoolAdminsModule: FeatureModule = {
  id: 'school-admins',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: SCHOOL_ADMIN_PATHS.list,
          handle: { title: 'School Admins', breadcrumb: 'School Admins' },
          lazy: async () => ({
            Component: (await import('./pages/SchoolAdminListPage')).SchoolAdminListPage,
          }),
        },
        {
          path: SCHOOL_ADMIN_PATHS.create,
          handle: { title: 'Add School Admin', breadcrumb: 'Add School Admin' },
          lazy: formPage,
        },
        {
          path: SCHOOL_ADMIN_PATHS.detailPattern,
          handle: { title: 'School Admin', breadcrumb: 'School Admin' },
          lazy: async () => ({
            Component: (await import('./pages/SchoolAdminDetailsPage')).SchoolAdminDetailsPage,
          }),
        },
        {
          path: SCHOOL_ADMIN_PATHS.editPattern,
          handle: { title: 'Edit School Admin', breadcrumb: 'Edit School Admin' },
          lazy: formPage,
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'school-admins',
      label: 'School Admins',
      to: SCHOOL_ADMIN_PATHS.list,
      icon: UserCog,
      access: ACCESS,
      order: 21,
    },
  ],
};
