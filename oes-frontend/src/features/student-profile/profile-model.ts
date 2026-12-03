import { env } from '@/app/configuration/env';
import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type PhotoContentType,
  type StudentProfile,
  type UpdateStudentProfileRequest,
} from '@/types/student-profile';
import { isOneRepeatedCharacter } from '@/utils/password-rules';
import { email, maxLength, minLength, required, type Validator } from '@/utils/validators';

// --- Contact details and address --------------------------------------------------------------

export type ContactFormValues = {
  email: string;
  mobile: string;
  parentGuardianName: string;
  address: string;
};

/** KEEP IN SYNC with registration limits (oes-backend registration.rules.ts FIELD_LIMITS). */
export const CONTACT_LIMITS = {
  email: 254,
  mobile: 20,
  mobileDigitsMin: 7,
  mobileDigitsMax: 15,
  nameMin: 2,
  parentGuardianName: 100,
  address: 500,
} as const;

export const PROFILE_MESSAGES = {
  emailRequired: 'Enter your email address.',
  emailInvalid: 'Enter a valid email address, like name@example.com.',
  emailTaken: 'Another account already uses this email address.',
  mobileRequired: 'Enter your mobile number.',
  mobileInvalid: `Enter a mobile number with ${String(CONTACT_LIMITS.mobileDigitsMin)} to ${String(CONTACT_LIMITS.mobileDigitsMax)} digits. You can start with + and a country code.`,
  mobileTaken: 'Another account already uses this mobile number.',
  guardianRequired: "Enter a parent or guardian's name.",
  guardianTooShort: `Name must be at least ${String(CONTACT_LIMITS.nameMin)} characters.`,
  addressRequired: 'Enter your address.',
  fieldRejected: 'Check this entry.',
  nothingChanged: 'There are no changes to save.',
} as const;

const MOBILE_CHARACTERS = /^\+?[\d\s().-]+$/;

/** "+91 98765-43210" → "+919876543210", the form the backend stores. */
export function normalizeMobile(value: string): string {
  return value.trim().replace(/[\s().-]/g, '');
}

const mobile: Validator<string> = (value) => {
  const text = value.trim();
  if (text === '') return undefined;
  const digits = normalizeMobile(text).replace('+', '').length;
  return MOBILE_CHARACTERS.test(text) &&
    digits >= CONTACT_LIMITS.mobileDigitsMin &&
    digits <= CONTACT_LIMITS.mobileDigitsMax
    ? undefined
    : PROFILE_MESSAGES.mobileInvalid;
};

const trimmed =
  (validator: Validator<string>): Validator<string> =>
  (value, values) =>
    validator(value.trim(), values);

export const CONTACT_VALIDATION: ValidationSchema<ContactFormValues> = {
  email: [
    required(PROFILE_MESSAGES.emailRequired),
    trimmed(email(PROFILE_MESSAGES.emailInvalid)),
    trimmed(maxLength(CONTACT_LIMITS.email)),
  ],
  mobile: [required(PROFILE_MESSAGES.mobileRequired), mobile],
  parentGuardianName: [
    required(PROFILE_MESSAGES.guardianRequired),
    trimmed(minLength(CONTACT_LIMITS.nameMin, PROFILE_MESSAGES.guardianTooShort)),
    trimmed(maxLength(CONTACT_LIMITS.parentGuardianName)),
  ],
  address: [required(PROFILE_MESSAGES.addressRequired), trimmed(maxLength(CONTACT_LIMITS.address))],
};

export function toContactValues(profile: StudentProfile): ContactFormValues {
  return {
    email: profile.contact.email,
    mobile: profile.contact.mobile,
    parentGuardianName: profile.contact.parentGuardianName ?? '',
    address: profile.address ?? '',
  };
}

/** Only the editable fields that changed, trimmed (mobile normalized). Null when nothing changed. */
export function toContactUpdate(
  values: ContactFormValues,
  profile: StudentProfile,
): UpdateStudentProfileRequest | null {
  const request: UpdateStudentProfileRequest = {};
  const nextEmail = values.email.trim();
  const nextMobile = normalizeMobile(values.mobile);
  const nextGuardian = values.parentGuardianName.trim();
  const nextAddress = values.address.trim();
  if (nextEmail.toLowerCase() !== profile.contact.email.toLowerCase()) request.email = nextEmail;
  if (nextMobile !== normalizeMobile(profile.contact.mobile)) request.mobile = nextMobile;
  if (nextGuardian !== (profile.contact.parentGuardianName ?? '')) {
    request.parentGuardianName = nextGuardian;
  }
  if (nextAddress !== (profile.address ?? '')) request.address = nextAddress;
  return Object.keys(request).length > 0 ? request : null;
}

const CONTACT_FIELDS: ReadonlySet<string> = new Set([
  'email',
  'mobile',
  'parentGuardianName',
  'address',
]);

/** Field errors for a failed contact update, in our own words (never backend text). */
export function contactServerErrors(
  error: unknown,
): Partial<Record<keyof ContactFormValues, string>> {
  const apiError = normalizeApiError(error);
  const result: Partial<Record<keyof ContactFormValues, string>> = {};
  for (const { field } of apiError.fieldErrors) {
    if (!CONTACT_FIELDS.has(field)) continue;
    const key = field as keyof ContactFormValues;
    if (apiError.kind === 'conflict' && key === 'email') result.email = PROFILE_MESSAGES.emailTaken;
    else if (apiError.kind === 'conflict' && key === 'mobile') {
      result.mobile = PROFILE_MESSAGES.mobileTaken;
    } else result[key] ??= PROFILE_MESSAGES.fieldRejected;
  }
  return result;
}

/** Summary for a failed save. Never shows backend text. */
export function saveErrorMessage(error: unknown, what: string): string {
  const apiError = normalizeApiError(error);
  switch (apiError.kind) {
    case 'validation':
      return `Your ${what} could not be saved. Check the highlighted details and try again.`;
    case 'conflict':
      return `Your ${what} could not be saved because another account already uses these details.`;
    case 'forbidden':
      return 'You are not allowed to change these details.';
    case 'network':
    case 'timeout':
    case 'rateLimited':
    case 'server':
      return apiError.userMessage;
    default:
      return apiError.status === 413
        ? 'The file is too large for the server. Choose a smaller photo.'
        : `Your ${what} could not be saved. Please try again.`;
  }
}

// --- Photo ----------------------------------------------------------------------------------

const TYPE_NAMES: Readonly<Record<PhotoContentType, string>> = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
};

export function describePhotoTypes(types: readonly PhotoContentType[]): string {
  return types.map((type) => TYPE_NAMES[type]).join(', ');
}

export function formatBytes(bytes: number): string {
  return bytes >= 1_048_576
    ? `${(bytes / 1_048_576).toFixed(1)} MB`
    : `${String(Math.round(bytes / 1024))} KB`;
}

/** First check only; the backend validates the image again before storing it. */
export function validatePhoto(
  file: { type: string; size: number },
  policy: StudentProfile['policy']['photo'],
): string | undefined {
  if (!policy.allowedTypes.includes(file.type as PhotoContentType)) {
    return `Choose a ${describePhotoTypes(policy.allowedTypes)} image.`;
  }
  if (file.size === 0) return 'This file is empty. Choose another photo.';
  if (file.size > policy.maxBytes) {
    return `This photo is too large. Choose one under ${formatBytes(policy.maxBytes)}.`;
  }
  return undefined;
}

/** The file's bytes as base64 (no `data:` prefix), for the R9 JSON body. */
export function readFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => {
      reject(reader.error ?? new Error('The photo could not be read.'));
    };
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}

/** A photo URL the page may display: an https URL or an in-app path. */
const BACKSLASH = String.fromCharCode(92);

export function safePhotoSrc(
  url: string | undefined | null,
  apiBaseUrl: string = env.apiBaseUrl,
): string | undefined {
  if (!url) return undefined;
  // The backend returns an API path (`/api/v1/student/profile/photo?v=…`): load it from the API
  // server, not the frontend's own origin, so the session cookie reaches it.
  if (url.startsWith('/') && !url.startsWith('//') && !url.includes(BACKSLASH)) {
    try {
      return new URL(url, new URL(apiBaseUrl).origin).href;
    } catch {
      return undefined;
    }
  }
  try {
    return new URL(url).protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}

// --- Change password ------------------------------------------------------------------------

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

export const PASSWORD_MESSAGES = {
  currentRequired: 'Enter your current password.',
  currentIncorrect: 'Your current password is incorrect.',
  newRequired: 'Enter a new password.',
  tooShort: (min: number) => `Use at least ${String(min)} characters.`,
  tooLong: (max: number) => `Use ${String(max)} characters or fewer.`,
  repeated: "Don't use one character repeated.",
  confirmRequired: 'Re-enter your new password.',
  confirmMismatch: "Passwords don't match.",
  rejected: 'Choose a different password. It does not meet the password rules.',
} as const;

/** Passwords are never trimmed: every character counts. */
export function changePasswordValidation(policy: {
  minLength: number;
  maxLength: number;
}): ValidationSchema<ChangePasswordValues> {
  return {
    currentPassword: [(value) => (value === '' ? PASSWORD_MESSAGES.currentRequired : undefined)],
    newPassword: [
      (value) => {
        if (value === '') return PASSWORD_MESSAGES.newRequired;
        if (value.length < policy.minLength) return PASSWORD_MESSAGES.tooShort(policy.minLength);
        if (value.length > policy.maxLength) return PASSWORD_MESSAGES.tooLong(policy.maxLength);
        return isOneRepeatedCharacter(value) ? PASSWORD_MESSAGES.repeated : undefined;
      },
    ],
    confirmPassword: [
      (value, values) => {
        if (value === '') return PASSWORD_MESSAGES.confirmRequired;
        return value === values.newPassword ? undefined : PASSWORD_MESSAGES.confirmMismatch;
      },
    ],
  };
}

/** Field errors for a failed password change (R5 error codes, OES-36). */
export function passwordServerErrors(
  error: unknown,
): Partial<Record<keyof ChangePasswordValues, string>> {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'CURRENT_PASSWORD_INCORRECT') {
    return { currentPassword: PASSWORD_MESSAGES.currentIncorrect };
  }
  if (apiError.kind !== 'validation') return {};
  const fields = new Set(apiError.fieldErrors.map(({ field }) => field));
  return {
    ...(fields.has('newPassword') || fields.size === 0
      ? { newPassword: PASSWORD_MESSAGES.rejected }
      : {}),
    ...(fields.has('confirmPassword')
      ? { confirmPassword: PASSWORD_MESSAGES.confirmMismatch }
      : {}),
  };
}
