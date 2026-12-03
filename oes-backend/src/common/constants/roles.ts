/**
 * Platform roles. Values must match the frontend (`oes-frontend/src/constants/roles.ts`) and
 * are part of the session contract. Authorization should check permissions where possible.
 * Roles are coarse groupings of permissions.
 */
export const ROLES = {
  STUDENT: 'STUDENT',
  SCHOOL_ADMIN: 'SCHOOL_ADMIN',
  PORTAL_ADMIN: 'PORTAL_ADMIN',
  ORGANIZATION_ADMIN: 'ORGANIZATION_ADMIN',
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];

/**
 * The fifth actor, Visitor, is not a stored role: it is any request without a valid session.
 * Visitors reach only routes that are public on purpose (marked `// PUBLIC:` next to the
 * route). Use `optionalAuth` when a public route behaves differently for a signed-in user.
 */
export const VISITOR = 'VISITOR' as const;

const ROLE_VALUES: ReadonlySet<string> = new Set(Object.values(ROLES));

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && ROLE_VALUES.has(value);
}

/**
 * Permission identifiers use `<module>:<action>` (e.g. `exams:publish`). Modules declare
 * their own constants in `<module>.permissions.ts`; shared code never enumerates them.
 */
export type Permission = string;
