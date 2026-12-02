import { type Role, ROLES } from '@/constants/roles';

/**
 * One dashboard per role (OES-35). Permission codes KEEP IN SYNC with the oes-backend
 * `permissions` reference data (migration 202612020005). The route guard checks the
 * permission; the backend still authorizes every API call on its own.
 */
export interface DashboardDefinition {
  path: string;
  permission: string;
  title: string;
  description: string;
}

export const DASHBOARDS: Readonly<Record<Role, DashboardDefinition>> = {
  [ROLES.STUDENT]: {
    path: '/app/student',
    permission: 'student-dashboard:view',
    title: 'Student dashboard',
    description: 'Your practice tests, exams and results will appear here.',
  },
  [ROLES.SCHOOL_ADMIN]: {
    path: '/app/school-admin',
    permission: 'school-admin-dashboard:view',
    title: 'School admin dashboard',
    description: "Your school's students, registrations and results will appear here.",
  },
  [ROLES.PORTAL_ADMIN]: {
    path: '/app/portal-admin',
    permission: 'portal-admin-dashboard:view',
    title: 'Portal admin dashboard',
    description: 'Schools, categories, exams and portal settings will appear here.',
  },
  [ROLES.ORGANIZATION_ADMIN]: {
    path: '/app/organization-admin',
    permission: 'organization-admin-dashboard:view',
    title: 'Organization admin dashboard',
    description: 'Organization-wide reports and administration will appear here.',
  },
};
