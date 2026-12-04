import { ShieldCheck } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { ADMIN_USER_PATHS } from './paths';

/**
 * Organization Admins with `users:manage`. Usability only: the backend authorizes every call
 * and takes the organization from the session (oes-backend ADR 0017).
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['users:manage'],
};

const formPage = async () => ({
  Component: (await import('./pages/AdminUserFormPage')).AdminUserFormPage,
});

export const adminUsersModule: FeatureModule = {
  id: 'admin-users',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: ADMIN_USER_PATHS.list,
          handle: { title: 'Admin users', breadcrumb: 'Admin users' },
          lazy: async () => ({
            Component: (await import('./pages/AdminUserListPage')).AdminUserListPage,
          }),
        },
        {
          path: ADMIN_USER_PATHS.create,
          handle: { title: 'Invite admin', breadcrumb: 'Invite admin' },
          lazy: formPage,
        },
        {
          path: ADMIN_USER_PATHS.detailPattern,
          handle: { title: 'Admin user', breadcrumb: 'Admin user' },
          lazy: async () => ({
            Component: (await import('./pages/AdminUserDetailsPage')).AdminUserDetailsPage,
          }),
        },
        {
          path: ADMIN_USER_PATHS.editPattern,
          handle: { title: 'Edit admin user', breadcrumb: 'Edit admin user' },
          lazy: formPage,
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'admin-users',
      label: 'Admin users',
      to: ADMIN_USER_PATHS.list,
      icon: ShieldCheck,
      access: ACCESS,
      order: 26,
    },
  ],
};
