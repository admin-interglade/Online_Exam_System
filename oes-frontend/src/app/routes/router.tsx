import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';

import { GuestOnly, RequireAuth, SignOutToContinue } from '@/app/access';
import { FullPageLoader } from '@/components/loaders/FullPageLoader';
import { AdminLayout, AuthLayout, PublicLayout } from '@/layouts';

import { FEATURE_MODULES } from './feature-registry';
// Statically imported: the error boundary already depends on it, so lazy loading gains nothing.
import { NotFoundPage } from './pages/NotFoundPage';
import { RouteErrorPage } from './pages/RouteErrorPage';
import { ROUTES } from './paths';
import { type FeatureModule, type RouteHandle } from './route-handle';

const handle = (value: RouteHandle): RouteHandle => value;

type RouteGroup = 'routes' | 'publicRoutes' | 'guestRoutes' | 'linkRoutes';

/**
 * Each feature's routes of one kind, wrapped in a pathless route with its own error boundary.
 * A crash in one feature then renders the error inside the layout's <Outlet /> — the sidebar,
 * header and every other feature keep working — instead of bubbling up to the root boundary
 * and wiping the whole screen.
 */
function featureGroups(group: RouteGroup, scope: 'app' | 'page'): RouteObject[] {
  return FEATURE_MODULES.filter((feature: FeatureModule) => (feature[group]?.length ?? 0) > 0).map(
    (feature) => ({
      id: `${group}:${feature.id}`,
      errorElement: <RouteErrorPage scope={scope} />,
      children: feature[group] ?? [],
    }),
  );
}

/**
 * Central route tree. Pages load lazily so each route ships as its own chunk.
 *   Public  → PublicLayout (landing + public site pages from features, 404)
 *   Guest   → AuthLayout   (login + feature guest routes such as registration; signed-in
 *                             users are redirected away)
 *   Link    → AuthLayout   (pages opened from emailed token links; signed-in users are asked
 *                             to sign out, never redirected, so the token is not lost)
 *   Private → AdminLayout  (requires a session; features nest here, and so does the 403 page)
 *
 * Error boundaries are nested: the root one is the last resort; /app and each layout have their
 * own, and every feature group has one inside its layout (see featureGroups).
 */
export const routes: RouteObject[] = [
  {
    errorElement: <RouteErrorPage />,
    HydrateFallback: FullPageLoader,
    children: [
      {
        element: <PublicLayout />,
        children: [
          ...featureGroups('publicRoutes', 'page'),
          {
            // Old public 403 address: the page now lives inside the app shell.
            path: ROUTES.LEGACY_UNAUTHORIZED,
            element: <Navigate to={ROUTES.UNAUTHORIZED} replace />,
          },
        ],
      },
      {
        element: <GuestOnly />,
        children: [
          {
            element: <AuthLayout />,
            children: featureGroups('guestRoutes', 'page'),
          },
        ],
      },
      {
        element: <AuthLayout />,
        children: [
          {
            element: <SignOutToContinue />,
            children: featureGroups('linkRoutes', 'page'),
          },
        ],
      },
      {
        element: <RequireAuth />,
        children: [
          {
            path: ROUTES.APP,
            element: <AdminLayout />,
            // AdminLayout itself failed: nothing of the shell can be trusted, show a full page.
            errorElement: <RouteErrorPage />,
            handle: handle({ breadcrumb: 'Home' }),
            children: [
              {
                // Catches errors of shell-level pages; features have their own boundary.
                errorElement: <RouteErrorPage scope="app" />,
                children: [
                  { index: true, element: <Navigate to={ROUTES.DASHBOARD} replace /> },
                  ...featureGroups('routes', 'app'),
                  {
                    path: ROUTES.UNAUTHORIZED,
                    handle: handle({ title: 'Access denied' }),
                    lazy: async () => ({
                      Component: (await import('./pages/UnauthorizedPage')).UnauthorizedPage,
                    }),
                  },
                  {
                    path: '*',
                    handle: handle({ title: 'Page not found' }),
                    Component: NotFoundPage,
                  },
                ],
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
