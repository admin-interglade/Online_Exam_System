import { FileUp } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { QUESTION_IMPORT_ACCESS, QUESTION_IMPORT_PATH } from './access';

/**
 * Bulk question import for Content Authors / Admins (`questions:read` + `questions:manage`).
 * Route guards are for usability; the backend must authorize every call.
 */
export const questionImportModule: FeatureModule = {
  id: 'question-import',
  routes: [
    {
      element: <RequireAccess requirement={QUESTION_IMPORT_ACCESS} />,
      children: [
        {
          path: QUESTION_IMPORT_PATH,
          handle: { title: 'Bulk import questions', breadcrumb: 'Bulk import questions' },
          lazy: async () => ({
            Component: (await import('./pages/BulkImportPage')).BulkImportPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'question-import',
      label: 'Question import',
      to: QUESTION_IMPORT_PATH,
      icon: FileUp,
      access: QUESTION_IMPORT_ACCESS,
      order: 23.5,
    },
  ],
};
