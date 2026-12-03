/**
 * Authentication endpoints (OES-35). CONFIRMED: implemented by the oes-backend `auth` module
 * (approved API references R2, R7, R6, R5). Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 *
 * The session is two HttpOnly cookies set by `login` and cleared by `logout`: a short-lived
 * access token and a refresh token scoped to the auth routes (ADR 0007). The frontend never
 * sees or stores either. There is no separate refresh endpoint in the approved API reference:
 * `session` (R7) renews an expired access token from the refresh cookie.
 */
export const AUTH_ENDPOINTS = {
  /** POST { identifier, password, rememberMe }: signs in (email, mobile number or username). */
  login: '/auth/login',
  /**
   * GET: the current user, roles, permissions, dashboard and session policy; renews an expired
   * access token from the refresh cookie; 401 when the session has ended.
   */
  session: '/auth/me',
  /** POST: revokes the server session and clears both session cookies (204). */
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
  /**
   * R5 PUT { currentPassword, newPassword, confirmPassword } (signed in). Answers
   * { status, otherSessionsRevoked, nextStep: 'CONTINUE' | 'SIGN_IN' }.
   */
  changePassword: '/auth/change-password',
  /**
   * POST { token, newPassword, confirmPassword } (public): accepts an admin invitation (oes-backend
   * ADR 0008). One generic error code (INVITATION_INVALID) for unknown, expired and used links.
   */
  acceptInvitation: '/auth/invitations/accept',
} as const;
