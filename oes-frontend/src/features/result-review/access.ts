import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * Who sees what (usability only: the backend authorizes every call, checks every transition and
 * audits every view, decision and publication).
 */
const CENTRAL_ADMINS = [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN];

/** Look at the review dashboard, an attempt's review and the publication status. */
export const RESULT_REVIEW_READ: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['results:read'],
};

/** Approve, withhold, disqualify, publish and schedule. */
export const RESULT_REVIEW_MANAGE: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['results:read', 'results:publish'],
};
