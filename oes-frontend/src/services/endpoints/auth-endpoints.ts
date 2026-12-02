/**
 * Authentication endpoints (OES-35). CONFIRMED: implemented by the oes-backend `auth` module
 * (approved API references R2, R7, R6). Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 *
 * The session is an HttpOnly cookie set by `login` and cleared by `logout`; the frontend never
 * sees or stores a token. There is no refresh endpoint: the approved design is a server-side
 * session with absolute and idle expiry (oes-backend docs/security.md).
 */
export const AUTH_ENDPOINTS = {
  /** POST { identifier, password, rememberMe }: signs in (email, mobile number or username). */
  login: '/auth/login',
  /** GET: the current user, roles, permissions and dashboard; 401 without a session. */
  session: '/auth/me',
  /** POST: ends the server session and clears the session cookie. */
  logout: '/auth/logout',
} as const;
