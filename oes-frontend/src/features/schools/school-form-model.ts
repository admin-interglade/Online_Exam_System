import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type CreateSchoolAdminRequest,
  type CreateSchoolRequest,
  type School,
  type SchoolCodeSource,
  type SchoolDetailsInput,
  type SchoolOptions,
  type SchoolStatus,
} from '@/types/schools';
import { email, maxLength, minLength, pattern, required } from '@/utils/validators';

/**
 * Form model for creating, onboarding and editing schools. Checks here are for usability only;
 * the backend validates everything again and alone decides whether a code is unique.
 */

export const SCHOOL_LIMITS = {
  name: 200,
  address: 500,
  city: 100,
  contactPerson: 100,
  phone: 20,
  adminNameMin: 2,
  adminName: 100,
  email: 254,
  username: 50,
} as const;

const PHONE_PATTERN = /^\+?[\d\s().-]+$/;
const USERNAME_PATTERN = /^[a-z][a-z0-9._-]{2,49}$/;

export const SCHOOL_MESSAGES = {
  codeTaken: 'Another school already uses this code. Enter a different one or generate a new code.',
  nameTaken: 'Another school already uses this name.',
  codeMissing: 'Generate a code first.',
  gradesMissing: 'Select at least one grade.',
  phone: 'Enter a phone number with 7–15 digits.',
  mobile: 'Enter a mobile number with 7–15 digits.',
  username: '3–50 characters, starting with a letter (a–z, 0–9, ".", "_", "-").',
  accountExists: 'An account already uses these details.',
} as const;

/** Values of the school details section (create and edit). Selects hold `null` when empty. */
export type SchoolDetailsValues = {
  name: string;
  board: string | null;
  address: string;
  city: string;
  state: string | null;
  contactPerson: string;
  email: string;
  phone: string;
  logoId: string | null;
  /** MultiSelect values are strings ("1"…"12"). */
  grades: string[];
};

export type OnboardingValues = SchoolDetailsValues & {
  codeSource: SchoolCodeSource;
  code: string;
  status: SchoolStatus;
  inviteAdmin: boolean;
  adminName: string;
  adminEmail: string;
  adminMobile: string;
  adminUsername: string;
};

export const EMPTY_DETAILS: SchoolDetailsValues = {
  name: '',
  board: null,
  address: '',
  city: '',
  state: null,
  contactPerson: '',
  email: '',
  phone: '',
  logoId: null,
  grades: [],
};

export const EMPTY_ONBOARDING: OnboardingValues = {
  ...EMPTY_DETAILS,
  codeSource: 'GENERATED',
  code: '',
  status: 'ACTIVE',
  inviteAdmin: true,
  adminName: '',
  adminEmail: '',
  adminMobile: '',
  adminUsername: '',
};

function digits(value: string): number {
  return value.replace(/\D/g, '').length;
}

const phoneDigits =
  (message: string) =>
  (value: string): string | undefined =>
    value.trim() !== '' && (digits(value) < 7 || digits(value) > 15) ? message : undefined;

/** Existing values of a school, for the edit form. Missing legacy values start empty. */
export function detailsFromSchool(school: School): SchoolDetailsValues {
  return {
    name: school.name,
    board: school.board,
    address: school.address ?? '',
    city: school.city ?? '',
    state: school.state,
    contactPerson: school.contactPerson ?? '',
    email: school.email ?? '',
    phone: school.phone ?? '',
    logoId: school.logo?.id ?? null,
    grades: school.grades.map(String),
  };
}

export const DETAILS_VALIDATION: ValidationSchema<SchoolDetailsValues> = {
  name: [required('Enter the school name.'), maxLength(SCHOOL_LIMITS.name)],
  board: [required('Choose the board or affiliation.')],
  address: [required('Enter the address.'), maxLength(SCHOOL_LIMITS.address)],
  city: [required('Enter the city.'), maxLength(SCHOOL_LIMITS.city)],
  state: [required('Choose the state.')],
  contactPerson: [required('Enter the contact person.'), maxLength(SCHOOL_LIMITS.contactPerson)],
  email: [required('Enter the school email address.'), email(), maxLength(SCHOOL_LIMITS.email)],
  phone: [
    required('Enter the school phone number.'),
    pattern(PHONE_PATTERN, SCHOOL_MESSAGES.phone),
    phoneDigits(SCHOOL_MESSAGES.phone),
  ],
  grades: [required(SCHOOL_MESSAGES.gradesMissing)],
};

/** Onboarding validation; the code rule comes from the backend's options. */
export function onboardingValidation(
  options: Pick<SchoolOptions, 'code'>,
): ValidationSchema<OnboardingValues> {
  const codePattern = new RegExp(options.code.pattern);
  const codeMessage = `Use ${String(options.code.minLength)}–${String(options.code.maxLength)} letters, digits or hyphens, starting with a letter or digit.`;
  return {
    ...(DETAILS_VALIDATION as ValidationSchema<OnboardingValues>),
    code: [
      (value, values) =>
        value.trim() === ''
          ? values.codeSource === 'GENERATED'
            ? SCHOOL_MESSAGES.codeMissing
            : 'Enter a school code.'
          : undefined,
      (value) =>
        value.trim() !== '' && !codePattern.test(value.trim().toUpperCase())
          ? codeMessage
          : undefined,
    ],
    ...adminValidation(),
  };
}

/** Values of the School Admin section (onboarding and "add School Admin"). */
export type AdminValues = Pick<
  OnboardingValues,
  'inviteAdmin' | 'adminName' | 'adminEmail' | 'adminMobile' | 'adminUsername'
>;

export const EMPTY_ADMIN: AdminValues = {
  inviteAdmin: true,
  adminName: '',
  adminEmail: '',
  adminMobile: '',
  adminUsername: '',
};

/** School Admin checks; they apply only while `inviteAdmin` is on. */
export function adminValidation(): ValidationSchema<AdminValues> {
  const onlyWhenInviting =
    (check: (value: string, values: AdminValues) => string | undefined) =>
    (value: string, values: AdminValues): string | undefined =>
      values.inviteAdmin ? check(value, values) : undefined;
  return {
    adminName: [
      onlyWhenInviting((value, values) =>
        required("Enter the School Admin's name.")(value, values),
      ),
      onlyWhenInviting((value, values) =>
        minLength(SCHOOL_LIMITS.adminNameMin)(value.trim(), values),
      ),
      onlyWhenInviting((value, values) => maxLength(SCHOOL_LIMITS.adminName)(value, values)),
    ],
    adminEmail: [
      onlyWhenInviting((value, values) =>
        required("Enter the School Admin's email address.")(value, values),
      ),
      onlyWhenInviting((value, values) => email()(value.trim(), values)),
    ],
    adminMobile: [
      onlyWhenInviting((value, values) =>
        required("Enter the School Admin's mobile number.")(value, values),
      ),
      onlyWhenInviting((value, values) =>
        pattern(PHONE_PATTERN, SCHOOL_MESSAGES.mobile)(value, values),
      ),
      onlyWhenInviting(phoneDigits(SCHOOL_MESSAGES.mobile)),
    ],
    adminUsername: [
      onlyWhenInviting((value, values) =>
        pattern(USERNAME_PATTERN, SCHOOL_MESSAGES.username)(value.trim().toLowerCase(), values),
      ),
    ],
  };
}

export function toDetailsInput(values: SchoolDetailsValues): SchoolDetailsInput {
  return {
    name: values.name.trim(),
    board: values.board ?? '',
    address: values.address.trim(),
    city: values.city.trim(),
    state: values.state ?? '',
    contactPerson: values.contactPerson.trim(),
    email: values.email.trim(),
    phone: values.phone.trim(),
    logoId: values.logoId,
    grades: values.grades.map(Number).sort((left, right) => left - right),
  };
}

export function toCreateRequest(values: OnboardingValues, requestId: string): CreateSchoolRequest {
  return {
    ...toDetailsInput(values),
    requestId,
    codeSource: values.codeSource,
    code: values.code.trim().toUpperCase(),
    status: values.status,
  };
}

export function toAdminRequest(values: AdminValues): CreateSchoolAdminRequest {
  const username = values.adminUsername.trim().toLowerCase();
  return {
    name: values.adminName.trim(),
    email: values.adminEmail.trim(),
    mobile: values.adminMobile.trim(),
    username: username === '' ? null : username,
  };
}

const DETAIL_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'board',
  'address',
  'city',
  'state',
  'contactPerson',
  'email',
  'phone',
  'logoId',
  'grades',
  'code',
]);

/** Field errors for a rejected create or update, in our own words where we know the case. */
export function schoolServerErrors(
  error: unknown,
): Partial<Record<keyof OnboardingValues, string>> {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'SCHOOL_CODE_TAKEN') return { code: SCHOOL_MESSAGES.codeTaken };
  if (apiError.code === 'SCHOOL_NAME_TAKEN') return { name: SCHOOL_MESSAGES.nameTaken };
  if (apiError.kind !== 'validation') return {};
  const errors: Partial<Record<keyof OnboardingValues, string>> = {};
  for (const { field, issue } of apiError.fieldErrors) {
    const key = field.split('.')[0] ?? '';
    if (DETAIL_FIELDS.has(key)) {
      errors[key as keyof OnboardingValues] = key === 'logoId' ? 'Upload the logo again.' : issue;
    }
  }
  return errors;
}

const ADMIN_FIELDS: Readonly<Record<string, keyof AdminValues>> = {
  name: 'adminName',
  email: 'adminEmail',
  mobile: 'adminMobile',
  username: 'adminUsername',
};

/** Field errors for a rejected School Admin creation. */
export function adminServerErrors(error: unknown): Partial<Record<keyof AdminValues, string>> {
  const apiError = normalizeApiError(error);
  const known = apiError.code === 'ACCOUNT_ALREADY_EXISTS' || apiError.kind === 'validation';
  if (!known) return {};
  const errors: Partial<Record<keyof AdminValues, string>> = {};
  for (const { field, issue } of apiError.fieldErrors) {
    const key = ADMIN_FIELDS[field];
    if (key) errors[key] = issue;
  }
  if (apiError.code === 'ACCOUNT_ALREADY_EXISTS' && Object.keys(errors).length === 0) {
    errors.adminEmail = SCHOOL_MESSAGES.accountExists;
  }
  return errors;
}

/** A sentence for a failed save, without backend wording. */
export function saveFailureMessage(error: unknown, what: string): string {
  const apiError = normalizeApiError(error);
  switch (apiError.code) {
    case 'SCHOOL_CODE_TAKEN':
      return SCHOOL_MESSAGES.codeTaken;
    case 'SCHOOL_NAME_TAKEN':
      return SCHOOL_MESSAGES.nameTaken;
    case 'ACCOUNT_ALREADY_EXISTS':
      return 'An account already uses this email address, mobile number or username.';
    case 'SCHOOL_INACTIVE':
      return 'This school is deactivated. Activate it before adding a School Admin.';
    case 'INVITATION_RESEND_COOLDOWN':
      return 'The invitation was sent a moment ago. Wait a minute before sending it again.';
    default:
      break;
  }
  switch (apiError.kind) {
    case 'validation':
      return `The ${what} could not be saved. Check the highlighted fields.`;
    case 'forbidden':
      return 'You do not have permission to manage schools.';
    case 'notFound':
      return 'This school no longer exists.';
    case 'network':
    case 'timeout':
    case 'rateLimited':
    case 'server':
      return apiError.userMessage;
    default:
      return `The ${what} could not be saved. Please try again.`;
  }
}

// --- logo -------------------------------------------------------------------------------

const TYPE_NAMES: Readonly<Record<string, string>> = {
  'image/png': 'PNG',
  'image/jpeg': 'JPEG',
  'image/webp': 'WebP',
};

export function describeLogoTypes(types: readonly string[]): string {
  return types.map((type) => TYPE_NAMES[type] ?? type).join(', ');
}

export function formatBytes(bytes: number): string {
  return bytes >= 1_048_576
    ? `${(bytes / 1_048_576).toFixed(1)} MB`
    : `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
}

/** First check only; the backend inspects the file's bytes again. */
export function validateLogo(
  file: { type: string; size: number },
  policy: SchoolOptions['logo'],
): string | undefined {
  if (!(policy.contentTypes as readonly string[]).includes(file.type)) {
    return `Choose a ${describeLogoTypes(policy.contentTypes)} image.`;
  }
  if (file.size === 0) return 'This file is empty. Choose another image.';
  if (file.size > policy.maxBytes) {
    return `This image is too large. Choose one under ${formatBytes(policy.maxBytes)}.`;
  }
  return undefined;
}

export function logoUploadFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.status === 413) return 'This image is too large for the server.';
  if (apiError.status === 415 || apiError.kind === 'validation') {
    return 'This file is not a supported image. Choose a PNG, JPEG or WebP file.';
  }
  if (['network', 'timeout', 'server', 'rateLimited'].includes(apiError.kind)) {
    return `The logo could not be uploaded. ${apiError.userMessage}`;
  }
  return 'The logo could not be uploaded. Please try again.';
}
