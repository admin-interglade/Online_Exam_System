import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';

import { GuestOnly, RequireAuth } from '@/app/access';
import { FullPageLoader } from '@/components/loaders/FullPageLoader';
import { AdminLayout, AuthLayout, PublicLayout } from '@/layouts';

import { FEATURE_MODULES } from './feature-registry';
// Statically imported: the error boundary already depends on it, so lazy loading gains nothing.
import { NotFoundPage } from './pages/NotFoundPage';
import { RouteErrorPage } from './pages/RouteErrorPage';
import { ROUTES } from './paths';
import { type RouteHandle } from './route-handle';

const handle = (value: RouteHandle): RouteHandle => value;

/**
 * Central route tree. Pages load lazily so each route ships as its own chunk.
 *   Public  → PublicLayout (landing + public site pages from features, 403, 404)
 *   Guest   → AuthLayout   (login + feature guest routes such as registration; signed-in
 *                             users are redirected away)
 *   Private → AdminLayout  (requires a session; features nest here)
 */
export const routes: RouteObject[] = [
  {
    errorElement: <RouteErrorPage />,
    HydrateFallback: FullPageLoader,
    children: [
      {
        element: <PublicLayout />,
        children: [
          ...FEATURE_MODULES.flatMap((feature) => feature.publicRoutes ?? []),
          {
            path: ROUTES.UNAUTHORIZED,
            handle: handle({ title: 'Access denied' }),
            lazy: async () => ({
              Component: (await import('./pages/UnauthorizedPage')).UnauthorizedPage,
            }),
          },
        ],
      },
      {
        element: <GuestOnly />,
        children: [
          {
            element: <AuthLayout />,
            children: [...FEATURE_MODULES.flatMap((feature) => feature.guestRoutes ?? [])],
          },
        ],
      },
      {
        element: <RequireAuth />,
        children: [
          {
            path: ROUTES.APP,
            element: <AdminLayout />,
            handle: handle({ breadcrumb: 'Home' }),
            children: [
              { index: true, element: <Navigate to={ROUTES.DASHBOARD} replace /> },
              ...FEATURE_MODULES.flatMap((feature) => feature.routes),
              {
                path: '*',
                handle: handle({ title: 'Page not found' }),
                Component: NotFoundPage,
              },
            ],
          },
        ],
      },
      {
        element: <PublicLayout />,
        children: [
          {
            path: ROUTES.NOT_FOUND,
            handle: handle({ title: 'Page not found' }),
            Component: NotFoundPage,
          },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
