import { Siren } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { OPERATIONS_PATHS, OPERATIONS_READ } from './access';

/**
 * Alerts, incidents, exam monitoring, readiness and monitoring settings for the operations team.
 * Route guards are for usability; the backend authorizes every call.
 */
export const operationsModule: FeatureModule = {
  id: 'operations',
  routes: [
    {
      element: <RequireAccess requirement={OPERATIONS_READ} />,
      children: [
        {
          path: OPERATIONS_PATHS.alerts,
          handle: { title: 'Operations', breadcrumb: 'Operations' },
          lazy: async () => ({
            Component: (await import('./pages/AlertsPage')).AlertsPage,
          }),
        },
        {
          path: OPERATIONS_PATHS.alertPattern,
          handle: { title: 'Alert', breadcrumb: 'Alert' },
          lazy: async () => ({
            Component: (await import('./pages/AlertDetailPage')).AlertDetailPage,
          }),
        },
        {
          path: OPERATIONS_PATHS.incidents,
          handle: { title: 'Incidents', breadcrumb: 'Incidents' },
          lazy: async () => ({
            Component: (await import('./pages/IncidentsPage')).IncidentsPage,
          }),
        },
        {
          path: OPERATIONS_PATHS.incidentPattern,
          handle: { title: 'Incident', breadcrumb: 'Incident' },
          lazy: async () => ({
            Component: (await import('./pages/IncidentDetailPage')).IncidentDetailPage,
          }),
        },
        {
          path: OPERATIONS_PATHS.examMonitoring,
          handle: { title: 'Exam monitoring', breadcrumb: 'Exam monitoring' },
          lazy: async () => ({
            Component: (await import('./pages/ExamMonitoringPage')).ExamMonitoringPage,
          }),
        },
        {
          path: OPERATIONS_PATHS.readiness,
          handle: { title: 'Monitoring readiness', breadcrumb: 'Readiness' },
          lazy: async () => ({
            Component: (await import('./pages/ReadinessPage')).ReadinessPage,
          }),
        },
        {
          path: OPERATIONS_PATHS.settings,
          handle: { title: 'Monitoring settings', breadcrumb: 'Settings' },
          lazy: async () => ({
            Component: (await import('./pages/SettingsPage')).SettingsPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'operations',
      label: 'Operations',
      to: OPERATIONS_PATHS.alerts,
      icon: Siren,
      access: OPERATIONS_READ,
      order: 90,
    },
  ],
};
