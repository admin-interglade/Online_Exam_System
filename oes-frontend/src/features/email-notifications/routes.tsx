import { Mail, MailCheck } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { EMAIL_NOTIFICATION_PATHS } from './paths';

/**
 * Usability only: the backend authorizes every call, scopes administrators to their
 * organization and students to their own emails, and decides what is masked.
 */
const ADMIN_ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN],
  allPermissions: ['email-notifications:read'],
};
const STUDENT_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['email-history:read'],
};

export const emailNotificationsModule: FeatureModule = {
  id: 'email-notifications',
  routes: [
    {
      element: <RequireAccess requirement={ADMIN_ACCESS} />,
      children: [
        {
          path: EMAIL_NOTIFICATION_PATHS.list,
          handle: { title: 'Email notifications', breadcrumb: 'Email notifications' },
          lazy: async () => ({
            Component: (await import('./pages/NotificationListPage')).NotificationListPage,
          }),
        },
        {
          path: EMAIL_NOTIFICATION_PATHS.detailPattern,
          handle: { title: 'Email notification', breadcrumb: 'Email notification' },
          lazy: async () => ({
            Component: (await import('./pages/NotificationDetailsPage')).NotificationDetailsPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={STUDENT_ACCESS} />,
      children: [
        {
          path: EMAIL_NOTIFICATION_PATHS.studentHistory,
          handle: { title: 'My emails', breadcrumb: 'My emails' },
          lazy: async () => ({
            Component: (await import('./pages/StudentEmailHistoryPage')).StudentEmailHistoryPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'email-notifications',
      label: 'Email notifications',
      to: EMAIL_NOTIFICATION_PATHS.list,
      icon: MailCheck,
      access: ADMIN_ACCESS,
      order: 79,
    },
    {
      id: 'student-email-history',
      label: 'My emails',
      to: EMAIL_NOTIFICATION_PATHS.studentHistory,
      icon: Mail,
      access: STUDENT_ACCESS,
      order: 88,
    },
  ],
};
