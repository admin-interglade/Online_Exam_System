import { ROLES } from '../../common/constants/roles.js';
import type { AccessRequirement } from '../../common/security/principal.js';

/**
 * School student registration and management (ADR 0013) uses existing grants: School Admins hold
 * `students:read` and `students:manage` for their own school (ADR 0003). The role is also
 * required, and the services refuse any principal without a school scope, so organization-level
 * admins (who hold the same permissions organization-wide) use their own screens instead.
 */
export const SCHOOL_STUDENTS_READ: AccessRequirement = {
  anyRole: [ROLES.SCHOOL_ADMIN],
  allPermissions: ['students:read'],
};

export const SCHOOL_STUDENTS_MANAGE: AccessRequirement = {
  anyRole: [ROLES.SCHOOL_ADMIN],
  allPermissions: ['students:read', 'students:manage'],
};

/** A student reading or giving their own guardian consent at first sign-in. */
export const OWN_CONSENT_READ: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['students:read'],
};

export const OWN_CONSENT_GIVE: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['student-profile:update'],
};
