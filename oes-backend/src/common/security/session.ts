import type { Request } from 'express';

import type { AppConfig } from '../../config/index.js';

import type { Principal } from './principal.js';

/**
 * Session contracts. The foundation defines them; the identity module implements them. The
 * frontend uses HttpOnly cookies (`withCredentials: true`), so the reference design is a
 * server-side session with two opaque tokens (ADR 0002, ADR 0007):
 *
 * - Access token: 256-bit random (`generateOpaqueToken`) in the session cookie, sent with every
 *   request, valid for SESSION_ACCESS_TOKEN_TTL_MINUTES.
 * - Refresh token: 256-bit random in a separate HttpOnly, SameSite=Strict cookie scoped to the
 *   auth routes. It renews the access token and is rotated each time; reuse of a rotated
 *   refresh token revokes the session (replay detection).
 * - Storage: only SHA-256 hashes of both tokens (`hashToken`) are stored, so a database leak
 *   does not yield usable sessions.
 * - Expiry: absolute TTL (SESSION_TTL_MINUTES) plus idle timeout (SESSION_IDLE_TIMEOUT_MINUTES,
 *   or the admin portal policy), both checked server-side on every request and refresh.
 * - Revocation: mark revoked in the store. Takes effect on the next request.
 * - Rotation: new tokens on login, refresh and password change (prevents session fixation).
 */

/**
 * The parts of a request that authentication reads. Every route's request satisfies it,
 * whatever its validated params/query/body types are.
 */
export type RequestLike = Pick<
  Request,
  'headers' | 'cookies' | 'signedCookies' | 'ip' | 'log' | 'deps' | 'principal'
>;

/** Resolves the caller for a request, or `null` when there is no valid session. */
export interface SessionResolver {
  resolve(request: RequestLike): Promise<Principal | null>;
}

export interface SessionRecord {
  readonly id: string;
  readonly userId: string;
  /** SHA-256 of the access token. */
  readonly tokenHash: string;
  readonly accessExpiresAt: Date;
  /** SHA-256 of the refresh token; `null` for sessions created before ADR 0007. */
  readonly refreshTokenHash: string | null;
  /** SHA-256 of the refresh token the last rotation replaced. */
  readonly previousRefreshTokenHash: string | null;
  readonly refreshedAt: Date | null;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  /** "Remember me" sessions use the extended TTL and idle timeout (OES-35). */
  readonly rememberMe: boolean;
  /** Idle timeout that applies to this session, fixed when it is created. */
  readonly idleTimeoutMinutes: number;
}

/** Persistence contract for server-side sessions. */
export interface SessionStore {
  create(
    record: Omit<SessionRecord, 'revokedAt' | 'previousRefreshTokenHash' | 'refreshedAt'>,
  ): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  touch(sessionId: string, seenAt: Date): Promise<void>;
  /** Ends one session; resolves `true` when it was still active. */
  revoke(sessionId: string): Promise<boolean>;
  /** Ends every active session of the user; returns how many were ended. */
  revokeAllForUser(userId: string): Promise<number>;
}

/** Default until the identity module exists: nobody is authenticated. Fails closed. */
export class NoSessionResolver implements SessionResolver {
  resolve(): Promise<Principal | null> {
    return Promise.resolve(null);
  }
}

/**
 * Path the refresh cookie is scoped to: the auth routes (`<API_PREFIX>/v1/auth`). The browser
 * sends the refresh token only to sign-in, current user (refresh), logout and password change,
 * never to business endpoints, so it is exposed to as little code and logging as possible.
 */
export function refreshCookiePath(config: Pick<AppConfig, 'server'>): string {
  return `${config.server.apiPrefix}/v1/auth`;
}

/**
 * Access-token (session) cookie attributes. Pass `maxAgeMs` for a persistent cookie; without it
 * the cookie ends with the browser session. Express takes milliseconds.
 */
export function accessCookieOptions(config: Pick<AppConfig, 'server'>, maxAgeMs?: number) {
  return {
    httpOnly: true,
    secure: config.server.requireHttps || config.server.crossSiteCookies,
    sameSite: config.server.crossSiteCookies ? ('none' as const) : ('lax' as const),
    path: '/',
    ...(maxAgeMs === undefined ? {} : { maxAge: maxAgeMs }),
  };
}

/** Refresh-token cookie attributes: HttpOnly, SameSite=Strict, scoped to the auth routes. */
export function refreshCookieOptions(config: Pick<AppConfig, 'server'>, maxAgeMs?: number) {
  return {
    httpOnly: true,
    secure: config.server.requireHttps || config.server.crossSiteCookies,
    sameSite: config.server.crossSiteCookies ? ('none' as const) : ('strict' as const),
    path: refreshCookiePath(config),
    ...(maxAgeMs === undefined ? {} : { maxAge: maxAgeMs }),
  };
}
