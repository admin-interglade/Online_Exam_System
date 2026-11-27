import { type Role } from '@/constants/roles';

/**
 * Permission identifiers. Features declare their own permission constants
 * (e.g. features/exams/permissions.ts) so shared code never changes when one is added.
 * Values must match what the backend returns.
 */
export type Permission = string;

/**
 * The signed-in user as the frontend models it. The mapping from the backend session
 * payload is PENDING BACKEND CONFIRMATION (see services/endpoints/auth-endpoints.ts).
 * This data drives UI only; the backend authorizes every request independently.
 */
export interface SessionUser {
  id: string;
  displayName: string;
  roles: Role[];
  permissions: Permission[];
}

/**
 * - `unknown`: the app has not yet determined whether a session exists.
 * - `authenticated` / `unauthenticated`: settled states.
 * - `expired`: a previously valid session was rejected by the API.
 */
export type SessionStatus = 'unknown' | 'authenticated' | 'unauthenticated' | 'expired';

/** Requirement a route, nav item or UI element can declare. All listed checks must pass. */
export interface AccessRequirement {
  /** User needs at least one of these roles. */
  anyRole?: readonly Role[];
  /** User needs every one of these permissions. */
  allPermissions?: readonly Permission[];
}
