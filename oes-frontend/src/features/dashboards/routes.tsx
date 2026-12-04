import { type RouteObject } from 'react-router';

import { RequireAccess } from '@/app/access';
import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule } from '@/app/routes/route-handle';
import { type Role, ROLES } from '@/constants/roles';

import { DASHBOARDS } from './dashboard-config';

function dashboardRoute(role: Role): RouteObject {
  const { path, permission, title } = DASHBOARDS[role];
  return {
    // Usability only: the backend authorizes every API call the dashboard makes.
    element: <RequireAccess requirement={{ allPermissions: [permission] }} />,
    children: [
      {
        path,
        handle: { title, breadcrumb: title },
        lazy: async () => {
          // The student dashboard is the R18 overview; other roles keep their landing page
          // until their own dashboard tickets.
          if (role === ROLES.STUDENT) {
            const { StudentDashboardPage } = await import('./student/StudentDashboardPage');
            return { Component: StudentDashboardPage };
          }
          if (role === ROLES.SCHOOL_ADMIN) {
            const { SchoolAdminDashboard } = await import('./school-admin/SchoolAdminDashboard');
            return { element: <SchoolAdminDashboard /> };
          }
          if (role === ROLES.PORTAL_ADMIN) {
            const { PortalAdminDashboard } = await import('./portal-admin/PortalAdminDashboard');
            return { element: <PortalAdminDashboard /> };
          }
          // Every role now has its own dashboard: the last one left is the Organization Admin's.
          const { OrganizationAdminDashboard } =
            await import('./organization-admin/OrganizationAdminDashboard');
          return { element: <OrganizationAdminDashboard /> };
        },
      },
      ...(role === ROLES.ORGANIZATION_ADMIN
        ? [
            {
              // A school's figures inside the organization dashboard (same access).
              path: `${path}/schools/:schoolId`,
              handle: { title: 'School dashboard', breadcrumb: 'School dashboard' },
              lazy: async () => {
                const { OrganizationSchoolDashboard } =
                  await import('./organization-admin/OrganizationSchoolDashboard');
                return { element: <OrganizationSchoolDashboard /> };
              },
            },
          ]
        : []),
    ],
  };
}

/** Role dashboards (OES-35) and the `/app/dashboard` redirect to the assigned one. */
export const dashboardsModule: FeatureModule = {
  id: 'dashboards',
  routes: [
    {
      path: ROUTES.DASHBOARD,
      lazy: async () => ({
        Component: (await import('./pages/DashboardRedirect')).DashboardRedirect,
      }),
    },
    ...Object.values(ROLES).map(dashboardRoute),
  ],
};
