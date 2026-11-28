import type { Permission, Role } from '../constants/roles.js';

import type { TenantRef } from './tenant.js';

/** The authenticated caller, resolved from the session by a `SessionResolver`. */
export interface Principal {
  readonly userId: string;
  readonly sessionId: string;
  readonly roles: readonly Role[];
  readonly permissions: readonly Permission[];
  /** `null` only for platform-level operators outside any organization. */
  readonly tenant: TenantRef | null;
  readonly expiresAt: Date;
}

/** Mirrors the frontend's `AccessRequirement`. All listed checks must pass. */
export interface AccessRequirement {
  /** Principal needs at least one of these roles. */
  readonly anyRole?: readonly Role[];
  /** Principal needs every one of these permissions. */
  readonly allPermissions?: readonly Permission[];
}

export function hasAnyRole(principal: Principal, roles: readonly Role[]): boolean {
  return roles.some((role) => principal.roles.includes(role));
}

export function hasAllPermissions(principal: Principal, permissions: readonly Permission[]) {
  return permissions.every((permission) => principal.permissions.includes(permission));
}

export function meetsRequirement(principal: Principal, requirement: AccessRequirement): boolean {
  if (requirement.anyRole && !hasAnyRole(principal, requirement.anyRole)) return false;
  if (requirement.allPermissions && !hasAllPermissions(principal, requirement.allPermissions)) {
    return false;
  }
  return true;
}

/** Resource ownership: true when the principal owns the resource (e.g. their own attempt). */
export function isOwner(principal: Principal, ownerUserId: string): boolean {
  return principal.userId === ownerUserId;
}
