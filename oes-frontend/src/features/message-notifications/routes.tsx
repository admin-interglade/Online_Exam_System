import { MessagesSquare } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { MESSAGE_NOTIFICATION_PATHS } from './paths';

/**
 * Usability only: the backend authorizes every call, scopes it to the organization, masks every
 * phone number and decides whether a retry is offered (`allowedActions`).
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN],
  allPermissions: ['message-notifications:read'],
};

export const messageNotificationsModule: FeatureModule = {
  id: 'message-notifications',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: MESSAGE_NOTIFICATION_PATHS.dashboard,
          handle: { title: 'SMS & WhatsApp notifications', breadcrumb: 'SMS & WhatsApp' },
          lazy: async () => ({
            Component: (await import('./pages/NotificationDashboardPage'))
              .NotificationDashboardPage,
          }),
        },
        {
          path: MESSAGE_NOTIFICATION_PATHS.history,
          handle: { title: 'Delivery history', breadcrumb: 'Delivery history' },
          lazy: async () => ({
            Component: (await import('./pages/DeliveryHistoryPage')).DeliveryHistoryPage,
          }),
        },
        {
          path: MESSAGE_NOTIFICATION_PATHS.detailPattern,
          handle: { title: 'Notification', breadcrumb: 'Notification' },
          lazy: async () => ({
            Component: (await import('./pages/NotificationDetailsPage')).NotificationDetailsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'message-notifications',
      label: 'SMS & WhatsApp',
      to: MESSAGE_NOTIFICATION_PATHS.dashboard,
      icon: MessagesSquare,
      access: ACCESS,
      order: 82,
    },
  ],
};
