import { Layers } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { CATEGORIES_VIEW, STUDENT_CATEGORIES_PATH } from './access';

/**
 * Student category management (Portal Admin). Viewing needs `student-categories:read`. Route
 * guards are for usability; the backend authorizes every call.
 */
export const studentCategoriesModule: FeatureModule = {
  id: 'student-categories',
  routes: [
    {
      element: <RequireAccess requirement={CATEGORIES_VIEW} />,
      children: [
        {
          path: STUDENT_CATEGORIES_PATH,
          handle: { title: 'Student categories', breadcrumb: 'Student categories' },
          lazy: async () => ({
            Component: (await import('./pages/StudentCategoriesPage')).StudentCategoriesPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'student-categories',
      label: 'Student categories',
      to: STUDENT_CATEGORIES_PATH,
      icon: Layers,
      access: CATEGORIES_VIEW,
      order: 23,
    },
  ],
};
