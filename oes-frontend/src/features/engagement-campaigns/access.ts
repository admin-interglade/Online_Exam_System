import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * Backend matrix (docs/engagement-campaigns-api.md, decision 1): `engagement-campaigns:read`,
 * `engagement-campaigns:manage` and `engagement-metrics:read` for Organization Admins and Portal
 * Admins. Usability only: the backend authorizes every call, takes the organization from the
 * session and answers 404 for another organization's campaign.
 */
const ADMIN_ROLES = [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN];

export const CAMPAIGN_READ: AccessRequirement = {
  anyRole: ADMIN_ROLES,
  allPermissions: ['engagement-campaigns:read'],
};

export const CAMPAIGN_MANAGE: AccessRequirement = {
  anyRole: ADMIN_ROLES,
  allPermissions: ['engagement-campaigns:read', 'engagement-campaigns:manage'],
};

export const METRICS_READ: AccessRequirement = {
  anyRole: ADMIN_ROLES,
  allPermissions: ['engagement-metrics:read'],
};
