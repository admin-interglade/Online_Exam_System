import { BookOpenCheck } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { PRACTICE_ACCESS } from './access';
import {
  PRACTICE_ATTEMPT_PATTERN,
  PRACTICE_PATH,
  PRACTICE_RESULT_PATTERN,
  PRACTICE_RUN_PATTERN,
  PUBLIC_PRACTICE_PATH,
} from './paths';

/**
 * Practice tests. Visitors see the Practice Test page on the public site (and are asked to sign
 * in to start); students use the same page inside the app, then the instructions, the exam
 * runner and the result. Route guards are for usability; the backend authorizes every call and
 * an attempt can only be opened by its owner.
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
