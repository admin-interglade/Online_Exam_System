import { RadioTower } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { NOTIFICATION_CHANNEL_PATHS } from './paths';

/**
 * Usability only: the backend authorizes every call, returns `canManage`, and never returns a
 * provider credential. Changes need `notification-channels:manage` (Portal Admin).
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN],
  allPermissions: ['notification-channels:read'],
};

export const notificationChannelsModule: FeatureModule = {
  id: 'notification-channels',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: NOTIFICATION_CHANNEL_PATHS.settings,
          handle: { title: 'Notification channels', breadcrumb: 'Notification channels' },
          lazy: async () => ({
            Component: (await import('./pages/ChannelSettingsPage')).ChannelSettingsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'notification-channels',
      label: 'Notification channels',
      to: NOTIFICATION_CHANNEL_PATHS.settings,
      icon: RadioTower,
      access: ACCESS,
      order: 83,
    },
  ],
};
