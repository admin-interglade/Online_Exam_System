import { Trophy } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { LEADERBOARD_ADMIN_READ, STUDENT_LEADERBOARD_ACCESS } from './access';
import { LEADERBOARD_PATHS } from './paths';

/**
 * Leaderboard (oes-backend docs/leaderboard-api.md): the student's published leaderboard, and
 * per-exam rules, calculation and publication for central admins (opened from the exam event).
 * Route guards are for usability; the backend authorizes every call.
 */
export const leaderboardModule: FeatureModule = {
  id: 'leaderboard',
  routes: [
    {
      element: <RequireAccess requirement={STUDENT_LEADERBOARD_ACCESS} />,
      children: [
        {
          path: LEADERBOARD_PATHS.student,
          handle: { title: 'Leaderboard', breadcrumb: 'Leaderboard' },
          lazy: async () => ({
            Component: (await import('./pages/StudentLeaderboardPage')).StudentLeaderboardPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={LEADERBOARD_ADMIN_READ} />,
      children: [
        {
          path: LEADERBOARD_PATHS.managementPattern,
          handle: { title: 'Leaderboard management', breadcrumb: 'Leaderboard' },
          lazy: async () => ({
            Component: (await import('./pages/LeaderboardManagementPage'))
              .LeaderboardManagementPage,
          }),
        },
        {
          path: LEADERBOARD_PATHS.rulesPattern,
          handle: { title: 'Leaderboard rules', breadcrumb: 'Rules' },
          lazy: async () => ({
            Component: (await import('./pages/LeaderboardRulesPage')).LeaderboardRulesPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'student-leaderboard',
      label: 'Leaderboard',
      to: LEADERBOARD_PATHS.student,
      icon: Trophy,
      access: STUDENT_LEADERBOARD_ACCESS,
      order: 13.4,
    },
  ],
};
