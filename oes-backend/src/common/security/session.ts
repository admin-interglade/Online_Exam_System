import type { Request } from 'express';

import type { AppConfig } from '../../config/index.js';

import type { Principal } from './principal.js';

/**
 * Session contracts. The foundation defines them; the identity module implements them. The
 * frontend uses an HttpOnly session cookie (`withCredentials: true`), so the reference design
 * is a server-side session with an opaque token:
 *
 * - Token: 256-bit random (`generateOpaqueToken`), sent only in the session cookie.
 * - Storage: only the SHA-256 hash of the token (`hashToken`) is stored, so a database leak
 *   does not yield usable sessions.
 * - Expiry: absolute TTL (SESSION_TTL_MINUTES) plus idle timeout (SESSION_IDLE_TIMEOUT_MINUTES).
 * - Revocation: delete or mark revoked in the store. Takes effect on the next request.
 * - Rotation: issue a new token on login and on privilege change (prevents session fixation).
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
  readonly tokenHash: string;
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
  create(record: Omit<SessionRecord, 'revokedAt'>): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  touch(sessionId: string, seenAt: Date): Promise<void>;
  revoke(sessionId: string): Promise<void>;
  /** Ends every active session of the user; returns how many were ended. */
  revokeAllForUser(userId: string): Promise<number>;
}

/** Default until the identity module exists: nobody is authenticated. Fails closed. */
export class NoSessionResolver implements SessionResolver {
  resolve(): Promise<Principal | null> {
    return Promise.resolve(null);
  }
}

/** Session cookie attributes. Pass to `response.cookie(name, token, options)`. */
export function sessionCookieOptions(config: AppConfig) {
  return {
    httpOnly: true,
    secure: config.server.requireHttps,
    sameSite: 'lax' as const,
    path: '/',
    // Express takes milliseconds here (Set-Cookie Max-Age is still emitted in seconds).
    maxAge: config.security.session.ttlMinutes * 60_000,
  };
}
