import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/**
 * Who sees what (usability only: the backend authorizes every call, checks ownership of every
 * student download and audits every admin change).
 */
export const STUDENT_CERTIFICATES_ACCESS: AccessRequirement = {
  anyRole: [ROLES.STUDENT],
  allPermissions: ['results:read'],
};

const CENTRAL_ADMINS = [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN];

/** Issued certificates and templates (read). */
export const CERTIFICATES_READ: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['certificates:read'],
};

/** Regenerate, revoke, retry failed generation. */
export const CERTIFICATES_MANAGE: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['certificates:read', 'certificates:manage'],
};

/** Create, edit, activate and deactivate templates. */
export const TEMPLATES_MANAGE: AccessRequirement = {
  anyRole: CENTRAL_ADMINS,
  allPermissions: ['certificates:read', 'certificate-templates:manage'],
};
