import { useEffect } from 'react';
import { RouterProvider } from 'react-router';

import { watchRouterBreadcrumbs } from '@/error-tracking/router-breadcrumbs';
import { monitoring, watchRouter } from '@/services/observability';

import { router } from './routes/router';

/** Root component: renders the central router. Providers wrap it in main.tsx. */
export function App() {
  // Times route changes for the browser telemetry (backend docs/apm-tracing-metrics-api.md).
  useEffect(() => watchRouter(router, monitoring), []);
  // One breadcrumb per route change for error reports (route templates only).
  useEffect(() => watchRouterBreadcrumbs(router), []);
  return <RouterProvider router={router} />;
}
