import { Trophy } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import {
  LEVEL_3_RESULTS_PATHS,
  LEVEL_3_RESULTS_READ,
  STUDENT_LEVEL_3_RESULTS_ACCESS,
} from './access';

/**
 * Level 3 attendance, offline results, ranking and certificates. Admin screens, the student's
 * result and leaderboard, and the public certificate check. Route guards are for usability; the
 * backend authorizes every call.
 */
export const level3ResultsModule: FeatureModule = {
  id: 'level3-results',
  routes: [
    {
      element: <RequireAccess requirement={LEVEL_3_RESULTS_READ} />,
      children: [
        {
          path: LEVEL_3_RESULTS_PATHS.pattern,
          handle: { title: 'Level 3 results', breadcrumb: 'Results' },
          lazy: async () => ({
            Component: (await import('./pages/Level3ResultsPage')).Level3ResultsPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={STUDENT_LEVEL_3_RESULTS_ACCESS} />,
      children: [
        {
          path: LEVEL_3_RESULTS_PATHS.studentResult,
          handle: { title: 'Level 3 result', breadcrumb: 'Result' },
          lazy: async () => ({
            Component: (await import('./pages/StudentLevel3ResultPage')).StudentLevel3ResultPage,
          }),
        },
        {
          path: LEVEL_3_RESULTS_PATHS.studentLeaderboard,
          handle: { title: 'Level 3 leaderboard', breadcrumb: 'Leaderboard' },
          lazy: async () => ({
            Component: (await import('./pages/LeaderboardPage')).LeaderboardPage,
          }),
        },
      ],
    },
  ],
  publicRoutes: [
    {
      path: LEVEL_3_RESULTS_PATHS.verifyPattern,
      handle: { title: 'Certificate verification' },
      lazy: async () => ({
        Component: (await import('./pages/VerifyCertificatePage')).VerifyCertificatePage,
      }),
    },
  ],
  navigation: [
    {
      id: 'student-level-3-result',
      label: 'Level 3 result',
      to: LEVEL_3_RESULTS_PATHS.studentResult,
      icon: Trophy,
      access: STUDENT_LEVEL_3_RESULTS_ACCESS,
      order: 16,
    },
  ],
};
