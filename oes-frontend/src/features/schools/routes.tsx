import { School } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { SCHOOL_PATHS } from './paths';
import { SCHOOL_MANAGEMENT_ACCESS } from './permissions';

/**
 * School management and School Admin onboarding (oes-backend ADR 0008). Route guards are for
 * usability; the backend authorizes every call (`schools:manage`).
 */
export const schoolsModule: FeatureModule = {
  id: 'schools',
  routes: [
    {
      element: <RequireAccess requirement={SCHOOL_MANAGEMENT_ACCESS} />,
      children: [
        {
          path: SCHOOL_PATHS.list,
          handle: { title: 'Schools', breadcrumb: 'Schools' },
          lazy: async () => ({
            Component: (await import('./pages/SchoolListPage')).SchoolListPage,
          }),
        },
        {
          path: SCHOOL_PATHS.create,
          handle: { title: 'Onboard a school', breadcrumb: 'Onboard a school' },
          lazy: async () => ({
            Component: (await import('./pages/CreateSchoolPage')).CreateSchoolPage,
          }),
        },
        {
          path: SCHOOL_PATHS.detailPattern,
          handle: { title: 'School', breadcrumb: 'School' },
          lazy: async () => ({
            Component: (await import('./pages/SchoolDetailsPage')).SchoolDetailsPage,
          }),
        },
        {
          path: SCHOOL_PATHS.editPattern,
          handle: { title: 'Edit school', breadcrumb: 'Edit school' },
          lazy: async () => ({
            Component: (await import('./pages/EditSchoolPage')).EditSchoolPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'schools',
      label: 'Schools',
      to: SCHOOL_PATHS.list,
      icon: School,
      access: SCHOOL_MANAGEMENT_ACCESS,
      order: 20,
    },
  ],
};
