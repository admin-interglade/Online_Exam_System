import { AlarmClock, Megaphone } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { BROADCAST_PATHS } from './paths';

/**
 * Usability only: the backend authorizes every call, resolves every audience and decides which
 * broadcast can still be changed or cancelled.
 */
const READ_ACCESS: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN],
  allPermissions: ['broadcasts:read'],
};
const MANAGE_ACCESS: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN],
  allPermissions: ['broadcasts:manage'],
};

export const broadcastsModule: FeatureModule = {
  id: 'broadcasts',
  routes: [
    {
      element: <RequireAccess requirement={MANAGE_ACCESS} />,
      children: [
        {
          path: BROADCAST_PATHS.create,
          handle: { title: 'New broadcast', breadcrumb: 'New broadcast' },
          lazy: async () => ({
            Component: (await import('./pages/BroadcastFormPage')).BroadcastFormPage,
          }),
        },
        {
          path: BROADCAST_PATHS.editPattern,
          handle: { title: 'Edit broadcast', breadcrumb: 'Edit broadcast' },
          lazy: async () => ({
            Component: (await import('./pages/BroadcastFormPage')).BroadcastFormPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={READ_ACCESS} />,
      children: [
        {
          path: BROADCAST_PATHS.list,
          handle: { title: 'Broadcast announcements', breadcrumb: 'Broadcast announcements' },
          lazy: async () => ({
            Component: (await import('./pages/BroadcastListPage')).BroadcastListPage,
          }),
        },
        {
          path: BROADCAST_PATHS.reminders,
          handle: { title: 'Exam reminders', breadcrumb: 'Exam reminders' },
          lazy: async () => ({
            Component: (await import('./pages/ReminderSettingsPage')).ReminderSettingsPage,
          }),
        },
        {
          path: BROADCAST_PATHS.detailPattern,
          handle: { title: 'Broadcast', breadcrumb: 'Broadcast' },
          lazy: async () => ({
            Component: (await import('./pages/BroadcastDetailsPage')).BroadcastDetailsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'broadcasts',
      label: 'Broadcast announcements',
      to: BROADCAST_PATHS.list,
      icon: Megaphone,
      access: READ_ACCESS,
      order: 84,
    },
    {
      id: 'exam-reminders',
      label: 'Exam reminders',
      to: BROADCAST_PATHS.reminders,
      icon: AlarmClock,
      access: READ_ACCESS,
      order: 85,
    },
  ],
};
