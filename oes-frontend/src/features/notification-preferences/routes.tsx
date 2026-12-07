import { BellRing, History } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { STUDENT_NOTIFICATION_PATHS } from './paths';

/**
 * Usability only: the backend authorizes every call, always acts on the signed-in student's own
 * preferences and history, and enforces mandatory notifications whatever is saved.
 */
const PREFERENCES_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['notification-preferences:manage'],
};
const HISTORY_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['notification-history:read'],
};

export const notificationPreferencesModule: FeatureModule = {
  id: 'notification-preferences',
  routes: [
    {
      element: <RequireAccess requirement={PREFERENCES_ACCESS} />,
      children: [
        {
          path: STUDENT_NOTIFICATION_PATHS.preferences,
          handle: { title: 'Notification preferences', breadcrumb: 'Notification preferences' },
          lazy: async () => ({
            Component: (await import('./pages/PreferencesPage')).PreferencesPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={HISTORY_ACCESS} />,
      children: [
        {
          path: STUDENT_NOTIFICATION_PATHS.history,
          handle: { title: 'Notification history', breadcrumb: 'Notification history' },
          lazy: async () => ({
            Component: (await import('./pages/StudentNotificationHistoryPage'))
              .StudentNotificationHistoryPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'student-notification-history',
      label: 'Notification history',
      to: STUDENT_NOTIFICATION_PATHS.history,
      icon: History,
      access: HISTORY_ACCESS,
      order: 89,
    },
    {
      id: 'student-notification-preferences',
      label: 'Notification preferences',
      to: STUDENT_NOTIFICATION_PATHS.preferences,
      icon: BellRing,
      access: PREFERENCES_ACCESS,
      order: 90,
    },
  ],
};
