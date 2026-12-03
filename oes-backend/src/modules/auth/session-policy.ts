import { type Role, ROLES } from '../../common/constants/roles.js';

/**
 * Session lifetime rules (ADR 0007). Pure functions, unit-tested in isolation; the session
 * service applies them on every request and every token refresh, so the server, not a browser
 * timer, decides when a session ends.
 *
 * A session ends at the first of:
 * - its absolute expiry (`expiresAt`, fixed at sign-in), or
 * - its idle expiry (`lastSeenAt` + the idle timeout), where the idle timeout is the admin
 *   portal policy for Portal, School and Organization Admins and the standard (or "Remember
 *   me") timeout for students,
 * unless the student has an exam attempt in progress: then the session stays valid until the
 * attempt's hard deadline plus a short grace for the final submission, and no longer.
 */

export const ADMIN_ROLES: readonly Role[] = [
  ROLES.PORTAL_ADMIN,
  ROLES.SCHOOL_ADMIN,
  ROLES.ORGANIZATION_ADMIN,
];

/** True when any of the roles signs in to an administrative portal. */
export function isAdministrative(roles: readonly Role[]): boolean {
  return roles.some((role) => ADMIN_ROLES.includes(role));
}

export interface IdlePolicyDefaults {
  /** Standard session idle timeout (SESSION_IDLE_TIMEOUT_MINUTES). */
  readonly standardIdleMinutes: number;
  /** "Remember me" idle timeout (AUTH_REMEMBER_ME_IDLE_TIMEOUT_MINUTES). */
  readonly rememberMeIdleMinutes: number;
  /** Admin portal idle timeout (AUTH_ADMIN_IDLE_TIMEOUT_MINUTES). */
  readonly adminIdleMinutes: number;
  /** Warning before an admin session times out (AUTH_IDLE_WARNING_SECONDS). */
  readonly warningSeconds: number;
}

/** An organization's `auth.session-policy` setting; omitted fields use the defaults. */
export interface IdlePolicyOverride {
  readonly adminIdleTimeoutMinutes?: number | undefined;
  readonly idleWarningSeconds?: number | undefined;
}

export interface IdlePolicy {
  readonly idleTimeoutMinutes: number;
  /** Seconds before the idle expiry that the app warns; 0 = no warning. */
  readonly warningSeconds: number;
  /**
   * True for administrative sessions: the app tracks activity and warns before the idle
   * timeout. The server enforces the idle timeout for every session either way.
   */
  readonly enforced: boolean;
}

export function idlePolicyFor(
  roles: readonly Role[],
  rememberMe: boolean,
  defaults: IdlePolicyDefaults,
  override: IdlePolicyOverride = {},
): IdlePolicy {
  if (!isAdministrative(roles)) {
    return {
      idleTimeoutMinutes: rememberMe
        ? defaults.rememberMeIdleMinutes
        : defaults.standardIdleMinutes,
      warningSeconds: 0,
      enforced: false,
    };
  }
  // "Remember me" never relaxes the admin idle timeout; it only keeps the cookie across restarts.
  const idleTimeoutMinutes = override.adminIdleTimeoutMinutes ?? defaults.adminIdleMinutes;
  const warning = override.idleWarningSeconds ?? defaults.warningSeconds;
  // A warning as long as the timeout itself would show at once; keep at least 1 s of session.
  return {
    idleTimeoutMinutes,
    warningSeconds: Math.max(0, Math.min(warning, idleTimeoutMinutes * 60 - 1)),
    enforced: true,
  };
}

export interface SessionTimes {
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;
  readonly idleTimeoutMinutes: number;
}

export type SessionVerdict =
  | {
      readonly valid: true;
      /** When the session ends if nothing else happens. */
      readonly validUntil: Date;
      readonly idleExpiresAt: Date;
      /** An exam attempt in progress is what keeps (or will keep) this session valid. */
      readonly examInProgress: boolean;
    }
  | { readonly valid: false; readonly reason: 'IDLE' | 'EXPIRED' };

export function idleExpiry(times: SessionTimes): Date {
  return new Date(times.lastSeenAt.getTime() + times.idleTimeoutMinutes * 60_000);
}

/**
 * Decides whether a session is still valid at `now`.
 *
 * @param examDeadline Hard deadline of the student's exam attempt in progress, or `null`.
 *   Pass `undefined` when it was not looked up (the session is then judged on its own times).
 */
export function evaluateSession(
  times: SessionTimes,
  now: Date,
  examDeadline: Date | null | undefined,
  examGraceSeconds: number,
): SessionVerdict {
  const idleExpiresAt = idleExpiry(times);
  const normalUntil = Math.min(times.expiresAt.getTime(), idleExpiresAt.getTime());
  const examHold = examDeadline ? examDeadline.getTime() + examGraceSeconds * 1000 : null;
  const nowMs = now.getTime();

  if (examHold !== null && nowMs < examHold) {
    return {
      valid: true,
      validUntil: new Date(Math.max(normalUntil, examHold)),
      idleExpiresAt,
      examInProgress: true,
    };
  }
  if (nowMs < normalUntil) {
    return { valid: true, validUntil: new Date(normalUntil), idleExpiresAt, examInProgress: false };
  }
  return { valid: false, reason: times.expiresAt.getTime() <= nowMs ? 'EXPIRED' : 'IDLE' };
}

/** What a refresh token matched, for the rotation decision. */
export type RefreshMatch = 'current' | 'previous';

export type RefreshDecision = 'rotate' | 'concurrent' | 'replay';

/**
 * Refresh-token rotation (ADR 0007). The current token rotates. The token the last rotation
 * replaced is tolerated for `graceSeconds` (two tabs refreshing at once: the browser keeps the
 * winner's cookies), and is a replay after that, which revokes the session.
 */
export function refreshDecision(
  match: RefreshMatch,
  refreshedAt: Date | null,
  now: Date,
  graceSeconds: number,
): RefreshDecision {
  if (match === 'current') return 'rotate';
  if (refreshedAt && now.getTime() - refreshedAt.getTime() <= graceSeconds * 1000) {
    return 'concurrent';
  }
  return 'replay';
}
