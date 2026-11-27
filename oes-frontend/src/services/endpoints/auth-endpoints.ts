/**
 * Authentication endpoints — ALL PENDING BACKEND CONFIRMATION.
 *
 * Paths are deliberately `null` rather than guessed. Until the backend team confirms each
 * contract (path, method, request and response shape), the session layer treats the user as
 * signed out. Fill these in, then implement the mapping in services/auth/auth-service.ts.
 * See README → "Pending API contracts".
 */
export const AUTH_ENDPOINTS: {
  /** Returns the current session user, or 401 when there is no session. */
  readonly session: string | null;
  /** Ends the server session and clears the session cookie. */
  readonly logout: string | null;
} = {
  session: null,
  logout: null,
};
