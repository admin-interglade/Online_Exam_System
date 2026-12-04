import { FileUp } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import { BULK_UPLOAD_PATHS } from './paths';

/**
 * Bulk student registration by Excel/CSV for School Admins (`students:manage`, school-scoped).
 * Usability only: the backend authorizes every call and takes the school from the session.
 */
const ACCESS: AccessRequirement = {
  anyRole: [ROLES.SCHOOL_ADMIN],
  allPermissions: ['students:read', 'students:manage'],
};

export const schoolBulkUploadsModule: FeatureModule = {
  id: 'school-bulk-uploads',
  routes: [
    {
      element: <RequireAccess requirement={ACCESS} />,
      children: [
        {
          path: BULK_UPLOAD_PATHS.history,
          handle: { title: 'Upload history', breadcrumb: 'Bulk uploads' },
          lazy: async () => ({
            Component: (await import('./pages/BulkUploadHistoryPage')).BulkUploadHistoryPage,
          }),
        },
        {
          path: BULK_UPLOAD_PATHS.upload,
          handle: { title: 'Bulk student registration', breadcrumb: 'New upload' },
          lazy: async () => ({
            Component: (await import('./pages/BulkUploadPage')).BulkUploadPage,
          }),
        },
        {
          path: BULK_UPLOAD_PATHS.detailPattern,
          handle: { title: 'Upload', breadcrumb: 'Upload' },
          lazy: async () => ({
            Component: (await import('./pages/BulkUploadDetailsPage')).BulkUploadDetailsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'school-bulk-uploads',
      label: 'Bulk uploads',
      to: BULK_UPLOAD_PATHS.history,
      icon: FileUp,
      access: ACCESS,
      order: 24,
    },
  ],
};
