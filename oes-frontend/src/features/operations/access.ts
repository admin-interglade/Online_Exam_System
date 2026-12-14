import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

export const OPERATIONS_PATHS = {
  alerts: '/app/admin/operations',
  alert: (id: string) => `/app/admin/operations/alerts/${encodeURIComponent(id)}`,
  alertPattern: '/app/admin/operations/alerts/:alertId',
  incidents: '/app/admin/operations/incidents',
  incident: (id: string) => `/app/admin/operations/incidents/${encodeURIComponent(id)}`,
  incidentPattern: '/app/admin/operations/incidents/:incidentId',
  examMonitoring: '/app/admin/operations/exam-monitoring',
  readiness: '/app/admin/operations/readiness',
  settings: '/app/admin/operations/settings',
} as const;

/** Looking at alerts, incidents and monitoring: central admins with `operations:read`. */
export const OPERATIONS_READ: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['operations:read'],
};

/**
 * Acknowledging alerts, running incidents, changing windows and thresholds. Usability only: the
 * backend authorizes every call.
 */
export const OPERATIONS_MANAGE: AccessRequirement = {
  anyRole: [ROLES.PORTAL_ADMIN],
  allPermissions: ['operations:read', 'operations:manage'],
};
