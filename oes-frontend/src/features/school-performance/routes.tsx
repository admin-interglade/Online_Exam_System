import { Inbox, Trophy } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';
import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

import {
  SCHOOL_PERFORMANCE_DETAIL_PATTERN,
  SCHOOL_PERFORMANCE_PATH,
  SHARED_REPORT_DETAIL_PATTERN,
  SHARED_REPORTS_PATH,
} from './paths';

/**
 * School Performance Comparison. Usability only: the backend authorizes every call and takes the
 * organization (and, for School Admins, the school) from the session.
 */
export const SCHOOL_PERFORMANCE_ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['organization-admin-dashboard:view', 'results:read', 'reports:read'],
};

const SHARED_REPORTS_ACCESS: AccessRequirement = {
  anyRole: [ROLES.SCHOOL_ADMIN],
  allPermissions: ['reports:read'],
};

export const schoolPerformanceModule: FeatureModule = {
  id: 'school-performance',
  routes: [
    {
      element: <RequireAccess requirement={SCHOOL_PERFORMANCE_ACCESS} />,
      children: [
        {
          path: SCHOOL_PERFORMANCE_PATH,
          handle: { title: 'School performance', breadcrumb: 'School performance' },
          lazy: async () => ({
            Component: (await import('./SchoolPerformancePage')).SchoolPerformancePage,
          }),
        },
        {
          path: SCHOOL_PERFORMANCE_DETAIL_PATTERN,
          handle: { title: 'School performance', breadcrumb: 'School' },
          lazy: async () => ({
            Component: (await import('./SchoolPerformanceDetailPage')).SchoolPerformanceDetailPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={SHARED_REPORTS_ACCESS} />,
      children: [
        {
          path: SHARED_REPORTS_PATH,
          handle: { title: 'Shared reports', breadcrumb: 'Shared reports' },
          lazy: async () => ({
            Component: (await import('./SharedReportsPage')).SharedReportsPage,
          }),
        },
        {
          path: SHARED_REPORT_DETAIL_PATTERN,
          handle: { title: 'Shared report', breadcrumb: 'Report' },
          lazy: async () => ({
            Component: (await import('./SharedReportDetailPage')).SharedReportDetailPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'school-performance',
      label: 'School performance',
      to: SCHOOL_PERFORMANCE_PATH,
      icon: Trophy,
      access: SCHOOL_PERFORMANCE_ACCESS,
      order: 24,
    },
    {
      id: 'shared-reports',
      label: 'Shared reports',
      to: SHARED_REPORTS_PATH,
      icon: Inbox,
      access: SHARED_REPORTS_ACCESS,
      order: 31,
    },
  ],
};
