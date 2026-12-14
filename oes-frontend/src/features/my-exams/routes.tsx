import { ClipboardList } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { MY_EXAMS_ACCESS } from './access';
import { COPY } from './my-exams-model';
import { MY_EXAMS_PATHS } from './paths';

/**
 * My Exams: the student's upcoming and past exams in one place. The route guard is for
 * usability; the backend scopes every row to the session and decides every state.
 */
export const myExamsModule: FeatureModule = {
  id: 'my-exams',
  routes: [
    {
      element: <RequireAccess requirement={MY_EXAMS_ACCESS} />,
      children: [
        {
          path: MY_EXAMS_PATHS.list,
          handle: { title: COPY.pageTitle, breadcrumb: COPY.pageTitle },
          lazy: async () => ({
            Component: (await import('./pages/MyExamsPage')).MyExamsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'my-exams',
      label: COPY.navLabel,
      to: MY_EXAMS_PATHS.list,
      icon: ClipboardList,
      access: MY_EXAMS_ACCESS,
      order: 12.5,
    },
  ],
};
