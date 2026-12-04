import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type AdminRole,
  type AdminUser,
  type AdminUserInput,
  type AdminUserUpdate,
} from '@/types/admin-users';
import { email, maxLength, minLength, pattern, required } from '@/utils/validators';

import { LAST_ADMIN_ERROR } from './account-labels';

/** Invite / edit administrator form. Usability checks only; the backend validates everything. */

export type AdminValues = {
  name: string;
  email: string;
  mobile: string;
  role: AdminRole | null;
  reason: string;
};

export const EMPTY_ADMIN: AdminValues = {
  name: '',
  email: '',
  mobile: '',
  role: null,
  reason: '',
};

const PHONE_PATTERN = /^\+?[\d\s().-]+$/;
const MOBILE_MESSAGE = 'Enter a mobile number with 7–15 digits.';

const digits =
  (message: string) =>
  (value: string): string | undefined => {
    const count = value.replace(/\D/g, '').length;
    return value.trim() !== '' && (count < 7 || count > 15) ? message : undefined;
  };

export const ADMIN_VALIDATION: ValidationSchema<AdminValues> = {
  name: [
    required('Enter the full name.'),
    (value, values) => minLength(2)(value.trim(), values),
    maxLength(100),
  ],
  email: [required('Enter the email address.'), (value, values) => email()(value.trim(), values)],
  mobile: [
    required('Enter the contact number.'),
    pattern(PHONE_PATTERN, MOBILE_MESSAGE),
    digits(MOBILE_MESSAGE),
  ],
  role: [required('Choose the role.')],
  reason: [maxLength(500)],
};

export function valuesFromAccount(account: AdminUser): AdminValues {
  return {
    name: account.name ?? '',
    email: account.email,
    mobile: account.mobile,
    role: account.role,
    reason: '',
  };
}

export function toInput(values: AdminValues): AdminUserInput {
  return {
    name: values.name.trim(),
    email: values.email.trim().toLowerCase(),
    mobile: values.mobile.trim(),
    role: values.role ?? 'PORTAL_ADMIN',
  };
}

/**
 * Only what changed, so an edit never re-sends untouched fields. Contact details are left out
 * once they are locked (invitation accepted); a reason goes along only with a real change.
 */
export function changedInput(values: AdminValues, account: AdminUser): AdminUserUpdate {
  const next = toInput(values);
  const before = toInput(valuesFromAccount(account));
  const changes: AdminUserUpdate = {};
  if (next.name !== before.name) changes.name = next.name;
  if (account.contactEditable && next.email !== before.email) changes.email = next.email;
  if (account.contactEditable && next.mobile !== before.mobile) changes.mobile = next.mobile;
  if (next.role !== before.role) changes.role = next.role;
  const reason = values.reason.trim();
  if (Object.keys(changes).length > 0 && reason !== '') changes.reason = reason;
  return changes;
}

/** Field errors from a rejected save (`body.email` → `email`). */
export function adminServerErrors(error: unknown): Partial<Record<keyof AdminValues, string>> {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'LAST_ORGANIZATION_ADMIN') return { role: LAST_ADMIN_ERROR };
  if (apiError.code !== 'ACCOUNT_ALREADY_EXISTS' && apiError.kind !== 'validation') return {};
  const errors: Partial<Record<keyof AdminValues, string>> = {};
  for (const { field, issue } of apiError.fieldErrors) {
    const key = field.replace(/^body\./, '');
    if (key in EMPTY_ADMIN) errors[key as keyof AdminValues] = issue;
  }
  if (apiError.code === 'ACCOUNT_ALREADY_EXISTS' && Object.keys(errors).length === 0) {
    errors.email = 'An account already uses these details.';
  }
  return errors;
}

export function saveFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'LAST_ORGANIZATION_ADMIN') return LAST_ADMIN_ERROR;
  if (apiError.code === 'ACCOUNT_ALREADY_EXISTS') {
    return 'Another account already uses this email address or contact number.';
  }
  switch (apiError.kind) {
    case 'validation':
      return 'Check the highlighted fields and try again.';
    case 'forbidden':
      return 'You do not have permission to make this change.';
    case 'notFound':
      return 'This account no longer exists.';
    case 'conflict':
      return 'The account changed in the meantime (for example, the invitation was accepted). Refresh and try again.';
    case 'network':
    case 'timeout':
    case 'server':
    case 'rateLimited':
      return apiError.userMessage;
    default:
      return 'The account could not be saved. Please try again.';
  }
}
