import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { RESULT_REVIEW_READ } from './access';
import { RESULT_REVIEW_PATHS } from './paths';

/**
 * Result review and publication (oes-backend docs/result-review-api.md): review evaluated
 * results and proctoring flags, record decisions, then publish now or on a schedule. Opened from
 * the exam event. Route guards are for usability; the backend authorizes every call.
 */
export const resultReviewModule: FeatureModule = {
  id: 'result-review',
  routes: [
    {
      element: <RequireAccess requirement={RESULT_REVIEW_READ} />,
      children: [
        {
          path: RESULT_REVIEW_PATHS.reviewPattern,
          handle: { title: 'Result review', breadcrumb: 'Result review' },
          lazy: async () => ({
            Component: (await import('./pages/ResultReviewDashboard')).ResultReviewDashboard,
          }),
        },
        {
          path: RESULT_REVIEW_PATHS.attemptPattern,
          handle: { title: 'Attempt result review', breadcrumb: 'Attempt review' },
          lazy: async () => ({
            Component: (await import('./pages/ResultReviewDetailsPage')).ResultReviewDetailsPage,
          }),
        },
        {
          path: RESULT_REVIEW_PATHS.publishPattern,
          handle: { title: 'Publish results', breadcrumb: 'Publish results' },
          lazy: async () => ({
            Component: (await import('./pages/ResultPublicationPage')).ResultPublicationPage,
          }),
        },
      ],
    },
  ],
};
