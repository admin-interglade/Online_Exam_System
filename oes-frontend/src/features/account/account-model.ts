import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import { isOneRepeatedCharacter } from '@/utils/password-rules';

/**
 * Account security (R5): password-change checks and copy. Shape checks only; the backend
 * enforces the full password policy and always has the final say.
 */

export type ChangePasswordValues = {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
};

export const EMPTY_CHANGE_PASSWORD: ChangePasswordValues = {
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
};

export const CHANGE_PASSWORD_MESSAGES = {
  currentRequired: 'Enter your current password.',
  currentIncorrect: 'Your current password is incorrect.',
  newRequired: 'Enter a new password.',
  tooShort: (min: number) => `Use at least ${String(min)} characters.`,
  tooLong: (max: number) => `Use at most ${String(max)} characters.`,
  repeated: "Don't use one character over and over.",
  confirmRequired: 'Re-enter your new password.',
  confirmMismatch: "Passwords don't match.",
  rejected:
    "This password isn't allowed. Avoid common passwords, your current password, and your email address, mobile number or username.",
  rateLimited: 'Too many attempts. Please wait a few minutes and try again.',
  generic: "We couldn't change your password. Please try again in a moment.",
} as const;

/** Passwords are never trimmed: every character counts. */
export function changePasswordValidation(policy: {
  minLength: number;
  maxLength: number;
}): ValidationSchema<ChangePasswordValues> {
  return {
    currentPassword: [
      (value) => (value === '' ? CHANGE_PASSWORD_MESSAGES.currentRequired : undefined),
    ],
    newPassword: [
      (value) => {
        if (value === '') return CHANGE_PASSWORD_MESSAGES.newRequired;
        if (value.length < policy.minLength) {
          return CHANGE_PASSWORD_MESSAGES.tooShort(policy.minLength);
        }
        if (value.length > policy.maxLength) {
          return CHANGE_PASSWORD_MESSAGES.tooLong(policy.maxLength);
        }
        return isOneRepeatedCharacter(value) ? CHANGE_PASSWORD_MESSAGES.repeated : undefined;
      },
    ],
    confirmPassword: [
      (value, values) => {
        if (value === '') return CHANGE_PASSWORD_MESSAGES.confirmRequired;
        return value === values.newPassword ? undefined : CHANGE_PASSWORD_MESSAGES.confirmMismatch;
      },
    ],
  };
}

/** Field errors for a failed change, from the backend's error code and field details. */
export function changePasswordFieldErrors(
  error: unknown,
): Partial<Record<keyof ChangePasswordValues, string>> {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'CURRENT_PASSWORD_INCORRECT') {
    return { currentPassword: CHANGE_PASSWORD_MESSAGES.currentIncorrect };
  }
  if (apiError.kind !== 'validation') return {};
  const fields = new Set(apiError.fieldErrors.map(({ field }) => field.split('.').pop()));
  return {
    ...(fields.has('newPassword') || fields.size === 0
      ? { newPassword: CHANGE_PASSWORD_MESSAGES.rejected }
      : {}),
    ...(fields.has('confirmPassword')
      ? { confirmPassword: CHANGE_PASSWORD_MESSAGES.confirmMismatch }
      : {}),
  };
}

/** Message for a failure that is not about one field. */
export function changePasswordFailureMessage(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.kind === 'rateLimited') return CHANGE_PASSWORD_MESSAGES.rateLimited;
  return (['network', 'timeout', 'server'] as const).some((kind) => kind === apiError.kind)
    ? apiError.userMessage
    : CHANGE_PASSWORD_MESSAGES.generic;
}
