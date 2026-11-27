import { http } from '@/services/api/api-client';
import { isApiError } from '@/services/api/api-error';
import { AUTH_ENDPOINTS } from '@/services/endpoints';
import { type SessionUser } from '@/types/auth';

/**
 * Session API calls. The response mapping is PENDING BACKEND CONFIRMATION: once the session
 * contract is agreed, replace `mapSessionResponse` with a narrowing parser for the real
 * payload. Until then no request is made and the user is treated as signed out.
 */
function mapSessionResponse(_payload: unknown): SessionUser | null {
  // Intentionally strict: an unconfirmed payload shape must not grant UI access.
  return null;
}

/** React Query key for the current session. */
export const SESSION_QUERY_KEY = ['auth', 'session'] as const;

export const authService = {
  /**
   * Resolves the current session. Returns null when signed out (including 401), and throws
   * ApiError for any other failure so the caller can show a retryable error.
   */
  async fetchSession(signal?: AbortSignal): Promise<SessionUser | null> {
    if (!AUTH_ENDPOINTS.session) return null;
    try {
      const payload = await http.get<unknown>(AUTH_ENDPOINTS.session, {
        signal,
        skipAuthHandling: true,
      });
      return mapSessionResponse(payload);
    } catch (error: unknown) {
      if (isApiError(error) && error.kind === 'unauthorized') return null;
      throw error;
    }
  },

  /** Ends the server session. A no-op until the logout contract is confirmed. */
  async logout(): Promise<void> {
    if (!AUTH_ENDPOINTS.logout) return;
    await http.post<unknown>(AUTH_ENDPOINTS.logout, undefined, { skipAuthHandling: true });
  },
};
