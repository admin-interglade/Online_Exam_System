import { BellRing, MessageSquareText } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule } from '@/app/routes/route-handle';

import { ENGAGEMENT_USE } from './access';

/** The student's engagement messages and communication preferences. */
export const studentEngagementModule: FeatureModule = {
  id: 'student-engagement',
  routes: [
    {
      element: <RequireAccess requirement={ENGAGEMENT_USE} />,
      children: [
        {
          path: ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS,
          handle: { title: 'Your messages', breadcrumb: 'Your messages' },
          lazy: async () => ({
            Component: (await import('./pages/EngagementMessagesPage')).EngagementMessagesPage,
          }),
        },
        {
          path: ROUTES.STUDENT_COMMUNICATION_PREFERENCES,
          handle: { title: 'Communication preferences', breadcrumb: 'Communication preferences' },
          lazy: async () => ({
            Component: (await import('./pages/CommunicationPreferencesPage'))
              .CommunicationPreferencesPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'student-engagement-messages',
      label: 'Your messages',
      to: ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS,
      icon: MessageSquareText,
      access: ENGAGEMENT_USE,
      order: 91,
    },
    {
      id: 'student-communication-preferences',
      label: 'Communication preferences',
      to: ROUTES.STUDENT_COMMUNICATION_PREFERENCES,
      icon: BellRing,
      access: ENGAGEMENT_USE,
      order: 92,
    },
  ],
};
