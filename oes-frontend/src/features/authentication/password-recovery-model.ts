import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type PasswordRecoveryMethod,
  type RecoveryPolicy,
  type ResetPasswordRequest,
} from '@/types/password-recovery';

/**
 * Password recovery (R3, R4): input checks, password requirements and our own copy for every
 * server answer. Shape checks only: whether an account exists, and whether a link or code is
 * valid, is decided by the backend, which never says which.
 */

export const RECOVERY_LIMITS = { email: 254, mobileInput: 20 } as const;

/** Recovery is shown as three steps: account, verification (code or link), new password. */
export const RECOVERY_STEPS = 3;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_INPUT = /^\+?[\d\s().-]+$/;
/** What the backend generates: 256 bits, base64url, 43 characters. */
const RESET_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const RECOVERY_MESSAGES = {
  identifierRequired: 'Enter the email address or mobile number of your account.',
  emailRequired: 'Enter the email address of your account.',
  emailInvalid: 'Enter a valid email address, like name@example.com.',
  mobileRequired: 'Enter the mobile number of your account.',
  mobileInvalid:
    'Enter a mobile number with 7 to 15 digits. You can start with + and a country code.',
  /** Shown whatever happened to the request: it never says whether an account exists. */
  linkSent: (minutes: number) =>
    `If an account uses this email address, we've sent it a password reset link. The link works once and expires in ${String(minutes)} minutes. Check your spam folder if it doesn't arrive.`,
  codeSent:
    "If an account uses this mobile number, we've sent it a code by SMS. Enter the code and choose a new password.",
  codeResent:
    'If an account uses this mobile number, a new code is on its way. Earlier codes no longer work.',
  otpRequired: (length: number) => `Enter the ${String(length)}-digit code.`,
  otpFormat: (length: number) => `The code is ${String(length)} digits, numbers only.`,
  passwordRequired: 'Enter a new password.',
  passwordTooShort: (min: number) => `Use at least ${String(min)} characters.`,
  passwordTooLong: (max: number) => `Use at most ${String(max)} characters.`,
  passwordRepeated: "Don't use one character over and over.",
  passwordRejected:
    "This password isn't allowed. Avoid common passwords, your current password, and your email address, mobile number or username.",
  confirmRequired: 'Re-enter your new password.',
  confirmMismatch: "Passwords don't match.",
  linkInvalid:
    'This password reset link is invalid, has expired or has already been used. Request a new link to try again.',
  codeInvalid:
    'This code is incorrect, has expired or has already been used. Check the code, or request a new one.',
  rateLimited: 'Too many attempts. Please wait a few minutes and try again.',
  generic: "We couldn't complete your request. Please try again in a moment.",
  resetDone: 'Your password has been reset. Sign in with your new password.',
} as const;

// --- R3 Forgot Password form ----------------------------------------------------------------

export type ForgotPasswordValues = { method: PasswordRecoveryMethod; identifier: string };

export function validateIdentifier(
  method: PasswordRecoveryMethod,
  raw: string,
): string | undefined {
  const text = raw.trim();
  if (method === 'email') {
    if (text === '') return RECOVERY_MESSAGES.emailRequired;
    return EMAIL.test(text) && text.length <= RECOVERY_LIMITS.email
      ? undefined
      : RECOVERY_MESSAGES.emailInvalid;
  }
  if (text === '') return RECOVERY_MESSAGES.mobileRequired;
  if (!MOBILE_INPUT.test(text) || text.length > RECOVERY_LIMITS.mobileInput) {
    return RECOVERY_MESSAGES.mobileInvalid;
  }
  const digits = text.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15 ? undefined : RECOVERY_MESSAGES.mobileInvalid;
}

/**
 * Which recovery method an identifier asks for. With one configured method that is the answer;
 * with both, anything containing "@" is an email address and the rest a mobile number.
 */
export function inferRecoveryMethod(
  identifier: string,
  methods: readonly PasswordRecoveryMethod[],
): PasswordRecoveryMethod {
  if (methods.length === 1 && methods[0]) return methods[0];
  return identifier.includes('@') ? 'email' : 'mobile';
}

/** One field for both methods: the method follows from what was typed. */
export function forgotPasswordValidation(
  methods: readonly PasswordRecoveryMethod[],
): ValidationSchema<ForgotPasswordValues> {
  return {
    identifier: [
      (value) => {
        if (methods.length > 1 && value.trim() === '') return RECOVERY_MESSAGES.identifierRequired;
        return validateIdentifier(inferRecoveryMethod(value.trim(), methods), value);
      },
    ],
  };
}

// --- Reset link token -----------------------------------------------------------------------

/** Shape check only, so an obviously broken link is reported before the user types anything. */
export function isWellFormedResetToken(token: string | null): token is string {
  return token !== null && RESET_TOKEN.test(token);
}

// --- SMS code -------------------------------------------------------------------------------

/** Digits only, at most `length`: "123 456" pasted from an SMS → "123456". */
export function sanitizeOtp(text: string, length: number): string {
  return text.replace(/\D/g, '').slice(0, length);
}

export function validateOtp(code: string, length: number): string | undefined {
  if (code === '') return RECOVERY_MESSAGES.otpRequired(length);
  return new RegExp(`^\\d{${String(length)}}$`).test(code)
    ? undefined
    : RECOVERY_MESSAGES.otpFormat(length);
}

/** "0:45" for 45 seconds. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

// --- New password ---------------------------------------------------------------------------

export type NewPasswordValues = { otp: string; newPassword: string; confirmPassword: string };

export const EMPTY_NEW_PASSWORD: NewPasswordValues = {
  otp: '',
  newPassword: '',
  confirmPassword: '',
};

export interface PasswordRequirement {
  id: string;
  label: string;
  met: boolean;
}

/**
 * The configured requirements, each with whether `password` meets it, for the live checklist.
 * Mirrors the backend policy (length, no single repeated character). The backend also rejects
 * common passwords, the current password and the account's own details, which the browser
 * cannot fully check.
 */
export function passwordRequirements(
  password: string,
  policy: RecoveryPolicy['password'],
): PasswordRequirement[] {
  return [
    {
      id: 'length',
      label: `${String(policy.minLength)} to ${String(policy.maxLength)} characters (spaces count, a short phrase is easy to remember)`,
      met: password.length >= policy.minLength && password.length <= policy.maxLength,
    },
    {
      id: 'repeat',
      label: 'Not one character repeated',
      met: password.length > 0 && !isOneRepeatedCharacter(password),
    },
  ];
}

export type PasswordStrength = { score: 0 | 1 | 2 | 3 | 4; label: string };

/**
 * A rough strength hint for the meter: length, mixed case, digits and symbols. Guidance only;
 * it never blocks submission. The rules that do are the policy checks above and the backend's.
 */
export function passwordStrength(password: string, minLength: number): PasswordStrength {
  if (password === '') return { score: 0, label: '' };
  let score = 0;
  if (password.length >= minLength) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password) || password.length >= minLength * 2) score += 1;
  if (isOneRepeatedCharacter(password)) score = 1;
  const clamped = Math.max(1, score) as 1 | 2 | 3 | 4;
  const labels = { 1: 'Weak', 2: 'Fair', 3: 'Good', 4: 'Strong' } as const;
  return { score: clamped, label: labels[clamped] };
}

/** Checked by the server only; shown as guidance under the checklist. */
export const SERVER_ONLY_PASSWORD_RULES =
  "Don't reuse your current password, and avoid common passwords and your own email address, mobile number or username.";

function isOneRepeatedCharacter(password: string): boolean {
  return password.split(password.charAt(0)).join('') === '';
}

export function newPasswordValidation(
  policy: RecoveryPolicy,
  withCode: boolean,
): ValidationSchema<NewPasswordValues> {
  return {
    ...(withCode ? { otp: [(value: string) => validateOtp(value, policy.otpLength)] } : {}),
    // Passwords are never trimmed: every character counts.
    newPassword: [
      (value) => {
        if (value === '') return RECOVERY_MESSAGES.passwordRequired;
        if (value.length < policy.password.minLength) {
          return RECOVERY_MESSAGES.passwordTooShort(policy.password.minLength);
        }
        if (value.length > policy.password.maxLength) {
          return RECOVERY_MESSAGES.passwordTooLong(policy.password.maxLength);
        }
        return isOneRepeatedCharacter(value) ? RECOVERY_MESSAGES.passwordRepeated : undefined;
      },
    ],
    confirmPassword: [
      (value, values) => {
        if (value === '') return RECOVERY_MESSAGES.confirmRequired;
        return value === values.newPassword ? undefined : RECOVERY_MESSAGES.confirmMismatch;
      },
    ],
  };
}

export function toResetRequest(
  values: NewPasswordValues,
  credential: { method: 'email'; token: string } | { method: 'mobile'; identifier: string },
): ResetPasswordRequest {
  const passwords = { newPassword: values.newPassword, confirmPassword: values.confirmPassword };
  return credential.method === 'email'
    ? { method: 'email', token: credential.token, ...passwords }
    : { method: 'mobile', identifier: credential.identifier, otp: values.otp, ...passwords };
}

// --- Server answers -------------------------------------------------------------------------

export type ResetFailure =
  | { kind: 'credential'; message: string }
  | { kind: 'password'; message: string }
  | { kind: 'other'; message: string };

/** Our own copy for a failed reset, chosen by the backend's error code. */
export function describeResetFailure(error: unknown, method: PasswordRecoveryMethod): ResetFailure {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'PASSWORD_RESET_INVALID') {
    return {
      kind: 'credential',
      message: method === 'email' ? RECOVERY_MESSAGES.linkInvalid : RECOVERY_MESSAGES.codeInvalid,
    };
  }
  if (
    apiError.kind === 'validation' &&
    apiError.fieldErrors.some(({ field }) => field.endsWith('newPassword'))
  ) {
    return { kind: 'password', message: RECOVERY_MESSAGES.passwordRejected };
  }
  return { kind: 'other', message: describeRequestFailure(error) };
}

/** Copy for a failure that is not about the credential or the password. */
export function describeRequestFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.kind === 'rateLimited') return RECOVERY_MESSAGES.rateLimited;
  const known = ['network', 'timeout', 'server'] as const;
  return (known as readonly string[]).includes(apiError.kind)
    ? apiError.userMessage
    : RECOVERY_MESSAGES.generic;
}
