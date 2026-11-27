import { type AccessRequirement, type SessionUser } from '@/types/auth';

/**
 * Central authorization check used by route guards, navigation and <Can>.
 * This is a usability layer only — the backend must enforce the same rules.
 *
 * @returns true when `user` satisfies every part of `requirement`; an absent
 * requirement only requires a signed-in user.
 */
export function hasAccess(
  user: SessionUser | null,
  requirement: AccessRequirement | undefined,
): boolean {
  if (!user) return false;
  if (!requirement) return true;
  const { anyRole, allPermissions } = requirement;
  if (anyRole && anyRole.length > 0 && !anyRole.some((role) => user.roles.includes(role))) {
    return false;
  }
  if (allPermissions && !allPermissions.every((perm) => user.permissions.includes(perm))) {
    return false;
  }
  return true;
}
