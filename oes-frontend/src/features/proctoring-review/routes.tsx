import { ShieldAlert } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { PROCTORING_REVIEW_PATHS, PROCTORING_REVIEW_READ } from './access';

/**
 * Proctoring review (docs/proctoring-rules-api.md): attempts the violation rules flagged or
 * paused, each attempt's integrity score and rule evaluations, and resuming a paused attempt.
 * Route guards are for usability; the backend authorizes and audits every call.
 */
export const proctoringReviewModule: FeatureModule = {
  id: 'proctoring-review',
  routes: [
    {
      element: <RequireAccess requirement={PROCTORING_REVIEW_READ} />,
      children: [
        {
          path: PROCTORING_REVIEW_PATHS.queue,
          handle: { title: 'Proctoring review', breadcrumb: 'Proctoring review' },
          lazy: async () => ({
            Component: (await import('./pages/ReviewQueuePage')).ReviewQueuePage,
          }),
        },
        {
          path: PROCTORING_REVIEW_PATHS.attemptPattern,
          handle: { title: 'Attempt integrity', breadcrumb: 'Attempt integrity' },
          lazy: async () => ({
            Component: (await import('./pages/AttemptIntegrityPage')).AttemptIntegrityPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'proctoring-review',
      label: 'Proctoring review',
      to: PROCTORING_REVIEW_PATHS.queue,
      icon: ShieldAlert,
      access: PROCTORING_REVIEW_READ,
      order: 23.9,
    },
  ],
};
