/**
 * Student self-registration (OES-33) and contact verification (OES-34). CONFIRMED: implemented
 * by the oes-backend `auth` module. Paths are relative to VITE_API_BASE_URL (`…/api/v1`).
 * The verification endpoints authenticate with the HttpOnly registration-flow cookie that
 * `register` sets; the browser sends it automatically (`withCredentials`).
 */
export const REGISTRATION_ENDPOINTS = {
  /** GET: schools, grades, genders, age range and password policy for the form. Public. */
  options: '/auth/registration-options',
  /** POST: creates a student account in "Pending Payment" status. Public, rate limited. */
  register: '/auth/register',
  /** GET: email/mobile verification state for the student being registered. */
  verificationStatus: '/auth/verification-status',
  /** POST { type }: issues the first code for a contact method. */
  sendOtp: '/auth/send-otp',
  /** POST { verificationId }: replaces the code (server-enforced cooldown and limit). */
  resendOtp: '/auth/resend-otp',
  /** POST { verificationId, otp }: verifies a code. */
  verifyOtp: '/auth/verify-otp',
  /** GET: the registered mobile number the MSG91 widget sends the code to. */
  mobileWidgetTarget: '/auth/mobile-widget-target',
  /** POST { accessToken }: marks the mobile verified with an MSG91 OTP widget token. */
  verifyMobileWidget: '/auth/verify-mobile-widget',
} as const;
