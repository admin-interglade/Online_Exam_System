import { BookOpen } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { STUDY_MATERIAL_PATHS } from './paths';

/**
 * Usability only: the backend authorizes every call and decides which actions each material
 * allows (`allowedActions`).
 */
const READ_ACCESS: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN],
  allPermissions: ['study-materials:read'],
};
const MANAGE_ACCESS: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN],
  allPermissions: ['study-materials:manage'],
};

export const studyMaterialsModule: FeatureModule = {
  id: 'study-materials',
  routes: [
    {
      element: <RequireAccess requirement={MANAGE_ACCESS} />,
      children: [
        {
          path: STUDY_MATERIAL_PATHS.create,
          handle: { title: 'New study material', breadcrumb: 'New study material' },
          lazy: async () => ({
            Component: (await import('./pages/StudyMaterialFormPage')).StudyMaterialFormPage,
          }),
        },
        {
          path: STUDY_MATERIAL_PATHS.editPattern,
          handle: { title: 'Edit study material', breadcrumb: 'Edit study material' },
          lazy: async () => ({
            Component: (await import('./pages/StudyMaterialFormPage')).StudyMaterialFormPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={READ_ACCESS} />,
      children: [
        {
          path: STUDY_MATERIAL_PATHS.list,
          handle: { title: 'Study materials', breadcrumb: 'Study materials' },
          lazy: async () => ({
            Component: (await import('./pages/StudyMaterialListPage')).StudyMaterialListPage,
          }),
        },
        {
          path: STUDY_MATERIAL_PATHS.detailPattern,
          handle: { title: 'Study material', breadcrumb: 'Study material' },
          lazy: async () => ({
            Component: (await import('./pages/StudyMaterialDetailPage')).StudyMaterialDetailPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'study-materials',
      label: 'Study materials',
      to: STUDY_MATERIAL_PATHS.list,
      icon: BookOpen,
      access: READ_ACCESS,
      order: 87,
    },
  ],
};
