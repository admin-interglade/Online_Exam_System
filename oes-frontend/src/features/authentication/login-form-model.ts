import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import { type LoginRequest } from '@/types/auth';
import { maxLength, required, type Validator } from '@/utils/validators';

export type LoginFormValues = {
  identifier: string;
  password: string;
  rememberMe: boolean;
};

export const EMPTY_LOGIN_FORM: LoginFormValues = {
  identifier: '',
  password: '',
  rememberMe: false,
};

/** KEEP IN SYNC with oes-backend `login-identifier.ts` and the password policy maximum. */
export const LOGIN_LIMITS = { identifier: 254, password: 128 } as const;

const MOBILE_INPUT = /^\+?[\d\s().-]+$/;
const USERNAME = /^[a-z][a-z0-9._-]{2,49}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const LOGIN_MESSAGES = {
  identifierRequired: 'Enter your email address, mobile number or username.',
  identifierInvalid:
    'Enter a valid email address (name@example.com), a mobile number with 7 to 15 digits, or your username.',
  passwordRequired: 'Enter your password.',
  invalidCredentials:
    'The email address, mobile number, username or password is incorrect. Check them and try again.',
  locked: (minutes: number | null) =>
    minutes
      ? `Your account is temporarily locked after too many failed attempts. Try again in about ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}, or contact support.`
      : 'Your account is temporarily locked after too many failed attempts. Try again later, or contact support.',
  verificationRequired:
    'Your email address and mobile number must be verified before you can sign in.',
  disabled: "This account can't sign in right now. Please contact support.",
  examActive:
    'You have an exam in progress on another device. Continue it there. If you cannot, ask your invigilator or support for help.',
  generic: "We couldn't sign you in. Please try again in a moment.",
} as const;

/** Shape check only. Whether an account exists is never decided in the browser. */
export const identifierFormat: Validator<string> = (value) => {
  const text = value.trim();
  if (text === '') return undefined;
  if (text.includes('@')) return EMAIL.test(text) ? undefined : LOGIN_MESSAGES.identifierInvalid;
  if (MOBILE_INPUT.test(text)) {
    const digits = text.replace(/\D/g, '').length;
    return digits >= 7 && digits <= 15 ? undefined : LOGIN_MESSAGES.identifierInvalid;
  }
  return USERNAME.test(text) ? undefined : LOGIN_MESSAGES.identifierInvalid;
};

export const LOGIN_VALIDATION: ValidationSchema<LoginFormValues> = {
  identifier: [
    required(LOGIN_MESSAGES.identifierRequired),
    identifierFormat,
    (value) => maxLength(LOGIN_LIMITS.identifier)(value.trim(), EMPTY_LOGIN_FORM),
  ],
  // Not `required`: that trims, and a password is never trimmed or changed.
  password: [(value) => (value === '' ? LOGIN_MESSAGES.passwordRequired : undefined)],
};

/** The identifier is trimmed; the password is sent exactly as typed. */
export function toLoginRequest(values: LoginFormValues): LoginRequest {
  return {
    identifier: values.identifier.trim(),
    password: values.password,
    rememberMe: values.rememberMe,
  };
}

export type LoginFailure =
  | { kind: 'invalid'; message: string }
  | { kind: 'locked'; message: string }
  | { kind: 'verification'; message: string }
  | { kind: 'disabled'; message: string }
  | { kind: 'examActive'; message: string }
  | { kind: 'other'; message: string };

/** Our own copy for a failed sign-in, chosen by the backend's error code. */
export function describeLoginFailure(error: unknown): LoginFailure {
  const apiError = normalizeApiError(error);
  switch (apiError.code) {
    case 'INVALID_CREDENTIALS':
      return { kind: 'invalid', message: LOGIN_MESSAGES.invalidCredentials };
    case 'ACCOUNT_LOCKED': {
      const minutes = apiError.retryAfterSeconds
        ? Math.ceil(apiError.retryAfterSeconds / 60)
        : null;
      return { kind: 'locked', message: LOGIN_MESSAGES.locked(minutes) };
    }
    case 'CONTACT_VERIFICATION_REQUIRED':
      return { kind: 'verification', message: LOGIN_MESSAGES.verificationRequired };
    case 'ACCOUNT_DISABLED':
      return { kind: 'disabled', message: LOGIN_MESSAGES.disabled };
    case 'ACTIVE_EXAM_SESSION':
      return { kind: 'examActive', message: LOGIN_MESSAGES.examActive };
    default:
      break;
  }
  const known = ['network', 'timeout', 'rateLimited', 'server'] as const;
  return {
    kind: 'other',
    message: (known as readonly string[]).includes(apiError.kind)
      ? apiError.userMessage
      : LOGIN_MESSAGES.generic,
  };
}
