/**
 * Platform roles. The string values are PENDING BACKEND CONFIRMATION — they must match the
 * role codes the backend returns in the session payload (see README → Pending API contracts).
 */
export const ROLES = {
  STUDENT: 'STUDENT',
  SCHOOL_ADMIN: 'SCHOOL_ADMIN',
  PORTAL_ADMIN: 'PORTAL_ADMIN',
  ORGANIZATION_ADMIN: 'ORGANIZATION_ADMIN',
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];

/** Human-readable labels for display only — never for authorization decisions. */
export const ROLE_LABELS: Record<Role, string> = {
  [ROLES.STUDENT]: 'Student',
  [ROLES.SCHOOL_ADMIN]: 'School Admin',
  [ROLES.PORTAL_ADMIN]: 'Portal Admin',
  [ROLES.ORGANIZATION_ADMIN]: 'Organization Admin',
};

const ROLE_VALUES: ReadonlySet<string> = new Set(Object.values(ROLES));

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && ROLE_VALUES.has(value);
}
