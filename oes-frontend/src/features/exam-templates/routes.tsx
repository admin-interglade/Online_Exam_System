import { LayoutTemplate } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { EXAM_TEMPLATE_ACCESS, EXAM_TEMPLATE_PATHS } from './access';

const editorPage = async () => ({
  Component: (await import('./pages/TemplateEditorPage')).TemplateEditorPage,
});

/**
 * Exam templates for Portal Admins (`exams:read` + `exams:manage`). Route guards are for
 * usability; the backend authorizes every call and enforces publishing and version locking.
 */
export const examTemplatesModule: FeatureModule = {
  id: 'exam-templates',
  routes: [
    {
      element: <RequireAccess requirement={EXAM_TEMPLATE_ACCESS} />,
      children: [
        {
          path: EXAM_TEMPLATE_PATHS.list,
          handle: { title: 'Exam templates', breadcrumb: 'Exam templates' },
          lazy: async () => ({
            Component: (await import('./pages/TemplateListPage')).TemplateListPage,
          }),
        },
        {
          path: EXAM_TEMPLATE_PATHS.create,
          handle: { title: 'New exam template', breadcrumb: 'New template' },
          lazy: editorPage,
        },
        {
          path: EXAM_TEMPLATE_PATHS.detailPattern,
          handle: { title: 'Exam template', breadcrumb: 'Exam template' },
          lazy: editorPage,
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'exam-templates',
      label: 'Exam templates',
      to: EXAM_TEMPLATE_PATHS.list,
      icon: LayoutTemplate,
      access: EXAM_TEMPLATE_ACCESS,
      order: 23.7,
    },
  ],
};
