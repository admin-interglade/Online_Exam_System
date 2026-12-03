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
  /**
   * R3 POST { method: 'email' | 'mobile', identifier }: always 202 with the same generic
   * answer and the deployment's OTP/password policy, whether or not an account matched.
   */
  forgotPassword: '/auth/forgot-password',
  /**
   * R4 POST { method: 'email', token, newPassword, confirmPassword } or
   * { method: 'mobile', identifier, otp, newPassword, confirmPassword }. One generic error code
   * (PASSWORD_RESET_INVALID) for unknown, wrong, expired and used credentials.
   */
  resetPassword: '/auth/reset-password',
  /** R5 PUT { currentPassword, newPassword, confirmPassword } (signed in). */
  changePassword: '/auth/change-password',
  /**
   * POST { token, newPassword, confirmPassword } (public): accepts an admin invitation (oes-backend
   * ADR 0008). One generic error code (INVITATION_INVALID) for unknown, expired and used links.
   */
  acceptInvitation: '/auth/invitations/accept',
} as const;
