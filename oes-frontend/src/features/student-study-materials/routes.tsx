import { BookOpen } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { STUDENT_STUDY_MATERIALS_ACCESS } from './access';
import { STUDENT_STUDY_MATERIAL_PATHS } from './paths';

/**
 * The study material library for students. Route guards are for usability; the backend returns
 * only the materials the signed-in student may see.
 */
export const studentStudyMaterialsModule: FeatureModule = {
  id: 'student-study-materials',
  routes: [
    {
      element: <RequireAccess requirement={STUDENT_STUDY_MATERIALS_ACCESS} />,
      children: [
        {
          path: STUDENT_STUDY_MATERIAL_PATHS.list,
          handle: { title: 'Study materials', breadcrumb: 'Study materials' },
          lazy: async () => ({
            Component: (await import('./pages/StudentMaterialsPage')).StudentMaterialsPage,
          }),
        },
        {
          path: STUDENT_STUDY_MATERIAL_PATHS.detailPattern,
          handle: { title: 'Study material', breadcrumb: 'Study material' },
          lazy: async () => ({
            Component: (await import('./pages/StudentMaterialPage')).StudentMaterialPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'student-study-materials',
      label: 'Study materials',
      to: STUDENT_STUDY_MATERIAL_PATHS.list,
      icon: BookOpen,
      access: STUDENT_STUDY_MATERIALS_ACCESS,
      order: 15,
    },
  ],
};
