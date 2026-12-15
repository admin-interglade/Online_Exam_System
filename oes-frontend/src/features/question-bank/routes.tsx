import { ListChecks } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { QUESTION_BANK_ACCESS, QUESTION_BANK_PATHS } from './access';

/**
 * Question bank review for Portal and Organization Admins (`questions:read`; approving needs
 * `questions:review`, editing `questions:manage`). Route guards are for usability; the backend
 * authorizes every call.
 */
export const questionBankModule: FeatureModule = {
  id: 'question-bank',
  routes: [
    {
      element: <RequireAccess requirement={QUESTION_BANK_ACCESS} />,
      children: [
        {
          path: QUESTION_BANK_PATHS.list,
          handle: { title: 'Question bank', breadcrumb: 'Question bank' },
          lazy: async () => ({
            Component: (await import('./pages/QuestionBankPage')).QuestionBankPage,
          }),
        },
        {
          path: QUESTION_BANK_PATHS.detailPattern,
          handle: { title: 'Review question', breadcrumb: 'Question' },
          lazy: async () => ({
            Component: (await import('./pages/QuestionDetailPage')).QuestionDetailPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'question-bank',
      label: 'Question bank',
      to: QUESTION_BANK_PATHS.list,
      icon: ListChecks,
      access: QUESTION_BANK_ACCESS,
      order: 23.4,
    },
  ],
};
