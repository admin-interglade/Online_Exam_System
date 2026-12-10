import { BookOpenCheck } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { PRACTICE_ACCESS } from './access';
import {
  PRACTICE_ATTEMPT_PATTERN,
  PRACTICE_PATH,
  PRACTICE_RESULT_PATTERN,
  PRACTICE_REVIEW_PATTERN,
  PRACTICE_RUN_PATTERN,
  PUBLIC_PRACTICE_ATTEMPT_PATTERN,
  PUBLIC_PRACTICE_PATH,
  PUBLIC_PRACTICE_RESULT_PATTERN,
  PUBLIC_PRACTICE_REVIEW_PATTERN,
  PUBLIC_PRACTICE_RUN_PATTERN,
} from './paths';

/**
 * Practice tests. Visitors take the whole test on the public site (`/practice-test…`) without an
 * account; students use the same screens inside the app (`/app/practice…`). Route guards are for
 * usability; the backend authorizes every call and an attempt can only be opened by its owner
 * (a student by session, a visitor by the secret returned when the attempt was created).
 */
export const practiceTestModule: FeatureModule = {
  id: 'practice-test',
  publicRoutes: [
    {
      path: PUBLIC_PRACTICE_PATH,
      handle: { title: 'Practice test' },
      lazy: async () => ({
        Component: (await import('./pages/PracticeTestPage')).PracticeTestPage,
      }),
    },
    {
      path: PUBLIC_PRACTICE_ATTEMPT_PATTERN,
      handle: { title: 'Practice instructions' },
      lazy: async () => ({
        Component: (await import('./pages/PracticeInstructionsPage')).PracticeInstructionsPage,
      }),
    },
    {
      path: PUBLIC_PRACTICE_RUN_PATTERN,
      handle: { title: 'Practice test' },
      lazy: async () => ({
        Component: (await import('./pages/PracticeRunnerPage')).PracticeRunnerPage,
      }),
    },
    {
      path: PUBLIC_PRACTICE_RESULT_PATTERN,
      handle: { title: 'Practice result' },
      lazy: async () => ({
        Component: (await import('./pages/PracticeResultPage')).PracticeResultPage,
      }),
    },
    {
      path: PUBLIC_PRACTICE_REVIEW_PATTERN,
      handle: { title: 'Review answers' },
      lazy: async () => ({
        Component: (await import('./pages/PracticeReviewPage')).PracticeReviewPage,
      }),
    },
  ],
  routes: [
    {
      element: <RequireAccess requirement={PRACTICE_ACCESS} />,
      children: [
        {
          path: PRACTICE_PATH,
          handle: { title: 'Practice test', breadcrumb: 'Practice test' },
          lazy: async () => ({
            Component: (await import('./pages/PracticeTestPage')).PracticeTestPage,
          }),
        },
        {
          path: PRACTICE_ATTEMPT_PATTERN,
          handle: { title: 'Practice instructions', breadcrumb: 'Instructions' },
          lazy: async () => ({
            Component: (await import('./pages/PracticeInstructionsPage')).PracticeInstructionsPage,
          }),
        },
        {
          path: PRACTICE_RUN_PATTERN,
          handle: { title: 'Practice test', breadcrumb: 'Paper' },
          lazy: async () => ({
            Component: (await import('./pages/PracticeRunnerPage')).PracticeRunnerPage,
          }),
        },
        {
          path: PRACTICE_RESULT_PATTERN,
          handle: { title: 'Practice result', breadcrumb: 'Result' },
          lazy: async () => ({
            Component: (await import('./pages/PracticeResultPage')).PracticeResultPage,
          }),
        },
        {
          path: PRACTICE_REVIEW_PATTERN,
          handle: { title: 'Review answers', breadcrumb: 'Review' },
          lazy: async () => ({
            Component: (await import('./pages/PracticeReviewPage')).PracticeReviewPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'practice-test',
      label: 'Practice test',
      to: PRACTICE_PATH,
      icon: BookOpenCheck,
      access: PRACTICE_ACCESS,
      order: 12,
    },
  ],
};
