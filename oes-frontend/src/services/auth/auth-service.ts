import { isRole, type Role } from '@/constants/roles';
import { http } from '@/services/api/api-client';
import { ApiError, isApiError } from '@/services/api/api-error';
import { AUTH_ENDPOINTS } from '@/services/endpoints';
import { type LoginRequest, type SessionPolicy, type SessionUser } from '@/types/auth';

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * Narrowing parser for the backend's session policy (`data.session`). Returns undefined when it
 * is missing or malformed: the app then runs no idle timer, and the backend still enforces
 * every timeout itself.
 */
export function parseSessionPolicy(value: unknown): SessionPolicy | undefined {
  if (!isRecord(value)) return undefined;
  const expiresAt = typeof value.expiresAt === 'string' ? Date.parse(value.expiresAt) : NaN;
  const absolute =
    typeof value.absoluteExpiresAt === 'string' ? Date.parse(value.absoluteExpiresAt) : NaN;
  const idleTimeoutSeconds = nonNegativeInt(value.idleTimeoutSeconds);
  const idleWarningSeconds = nonNegativeInt(value.idleWarningSeconds);
  if (Number.isNaN(expiresAt) || idleTimeoutSeconds === null || idleWarningSeconds === null) {
    return undefined;
  }
  return {
    rememberMe: value.rememberMe === true,
    expiresAt,
    absoluteExpiresAt: Number.isNaN(absolute) ? expiresAt : absolute,
    idleTimeoutSeconds,
    idleWarningSeconds: Math.min(idleWarningSeconds, Math.max(0, idleTimeoutSeconds - 1)),
    idleTimeoutEnforced: value.idleTimeoutEnforced === true && idleTimeoutSeconds > 0,
    examInProgress: value.examInProgress === true,
  };
}

/**
 * Narrowing parser for the backend session payload (`{ data: { user, dashboard, session } }`,
 * OpenAPI `AuthSession`). Unknown role codes are dropped, and a dashboard is kept only when it
 * is one of the user's own supported roles, so a malformed or unexpected payload can never
 * grant more UI access than the backend assigned. Returns null when it is not a session.
 */
export function parseSessionUser(payload: unknown): SessionUser | null {
  if (!isRecord(payload) || !isRecord(payload.data) || !isRecord(payload.data.user)) return null;
  const { user, dashboard, session } = payload.data;
  if (typeof user.id !== 'string' || typeof user.displayName !== 'string') return null;
  const roles: Role[] = Array.isArray(user.roles) ? user.roles.filter(isRole) : [];
  const permissions = Array.isArray(user.permissions)
    ? user.permissions.filter((item): item is string => typeof item === 'string')
    : [];
  return {
    id: user.id,
    displayName: user.displayName,
    roles,
    permissions,
    dashboard: isRole(dashboard) && roles.includes(dashboard) ? dashboard : null,
    session: parseSessionPolicy(session),
  };
}

/** React Query key for the current session. */
export const SESSION_QUERY_KEY = ['auth', 'session'] as const;

export const authService = {
  /**
   * Resolves the current session. Returns null when signed out (including 401), and throws
   * ApiError for any other failure so the caller can show a retryable error.
   *
   * This is also the token refresh (ADR 0007): when the access token has expired, the backend
   * checks the HttpOnly refresh cookie (revocation, idle and absolute expiry) and rotates both
   * cookies before answering. The frontend never sees either token.
   */
  async fetchSession(signal?: AbortSignal): Promise<SessionUser | null> {
    try {
      const payload = await http.get<unknown>(AUTH_ENDPOINTS.session, {
        signal,
        skipAuthHandling: true,
      });
      return parseSessionUser(payload);
    } catch (error: unknown) {
      if (isApiError(error) && error.kind === 'unauthorized') return null;
      throw error;
    }
  },

  /**
   * Signs in. The backend sets the HttpOnly session cookie; nothing secret is returned or
   * kept here. Throws ApiError (e.g. INVALID_CREDENTIALS, ACCOUNT_LOCKED) on failure.
   */
  async login(request: LoginRequest): Promise<SessionUser> {
    const payload = await http.post<unknown>(
      AUTH_ENDPOINTS.login,
      {
        identifier: request.identifier,
        password: request.password,
        rememberMe: request.rememberMe,
      },
      // A 401 here means "wrong details", not an expired session.
      { skipAuthHandling: true },
    );
    const user = parseSessionUser(payload);
    if (!user) throw new ApiError('unknown', { cause: 'Unexpected login response shape' });
    return user;
  },

  /**
   * Ends the server session (revokes it) and clears both cookies. Throws ApiError when the
   * server did not confirm, so the caller never assumes a revocation that did not happen.
   */
  async logout(): Promise<void> {
    await http.post<unknown>(AUTH_ENDPOINTS.logout, undefined, { skipAuthHandling: true });
  },

  /**
   * Signs out on the server, retrying once after a network or server failure. Resolves `true`
   * only when the server confirmed (204); `false` means the revocation is NOT confirmed.
   */
  async logoutConfirmed(): Promise<boolean> {
    for (let attempt = 1; attempt <= LOGOUT_ATTEMPTS; attempt += 1) {
      try {
        await authService.logout();
        return true;
      } catch (error: unknown) {
        const retryable =
          isApiError(error) && ['network', 'timeout', 'server'].includes(error.kind);
        if (!retryable) return false;
      }
    }
    return false;
  },
};

const LOGOUT_ATTEMPTS = 2;
