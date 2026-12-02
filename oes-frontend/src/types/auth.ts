import { type Role } from '@/constants/roles';

/**
 * Permission identifiers. Features declare their own permission constants
 * (e.g. features/exams/permissions.ts) so shared code never changes when one is added.
 * Values must match what the backend returns.
 */
export type Permission = string;

/**
 * The signed-in user as the frontend models it, parsed from the backend's session payload
 * (`GET /auth/me`, `POST /auth/login`). This data drives UI only; the backend authorizes every
 * request independently.
 */
export interface SessionUser {
  id: string;
  displayName: string;
  /** Server-assigned roles. Unknown role codes are dropped when parsing. */
  roles: Role[];
  permissions: Permission[];
  /** Which dashboard the server says to open; null when no supported role was returned. */
  dashboard: Role | null;
}

/** What the login form sends. The identifier is trimmed; the password never is. */
export interface LoginRequest {
  identifier: string;
  password: string;
  rememberMe: boolean;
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
