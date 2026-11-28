import { type ValidationSchema } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import { type EnquiryRequest, type EnquiryType } from '@/types/public-site';
import { type Option } from '@/types/ui';
import { email, maxLength, minLength, required, type Validator } from '@/utils/validators';

export type EnquiryFormValues = {
  name: string;
  email: string;
  phone: string;
  school: string;
  enquiryType: EnquiryType | null;
  message: string;
  /** Set by the CAPTCHA widget; empty until the challenge is solved. */
  captchaToken: string;
};

export const EMPTY_ENQUIRY_FORM: EnquiryFormValues = {
  name: '',
  email: '',
  phone: '',
  school: '',
  enquiryType: null,
  message: '',
  captchaToken: '',
};

/**
 * Maximum lengths after trimming. KEEP IN SYNC with the backend validation for
 * `POST /contact-requests` (OES-32 does not state its limits yet; see README).
 */
export const ENQUIRY_LIMITS = {
  nameMin: 2,
  name: 100,
  email: 254,
  /** Characters as typed, including spaces and punctuation. */
  phone: 20,
  /** Digits allowed by E.164, the format the backend receives. */
  phoneDigitsMin: 7,
  phoneDigitsMax: 15,
  school: 150,
  message: 2000,
} as const;

export const ENQUIRY_TYPE_OPTIONS: readonly Option<EnquiryType>[] = [
  { value: 'STUDENT', label: 'Student' },
  { value: 'SCHOOL', label: 'School' },
];

export const ENQUIRY_MESSAGES = {
  nameRequired: 'Enter your name.',
  nameTooShort: `Name must be at least ${ENQUIRY_LIMITS.nameMin} characters.`,
  emailRequired: 'Enter your email address.',
  emailInvalid: 'Enter a valid email address, like name@example.com.',
  phoneRequired: 'Enter your phone number.',
  phoneInvalid: `Enter a valid phone number with ${ENQUIRY_LIMITS.phoneDigitsMin} to ${ENQUIRY_LIMITS.phoneDigitsMax} digits. You can start with + and a country code.`,
  typeRequired: 'Select whether this is a student or school enquiry.',
  messageRequired: 'Enter your message.',
  captchaRequired: 'Complete the security check.',
} as const;

const PHONE_CHARACTERS = /^\+?[\d\s().-]+$/;
const PHONE_SEPARATORS = /[\s().-]/g;

/** "+91 98765-43210" → "+919876543210". */
export function normalizePhone(value: string): string {
  return value.trim().replace(PHONE_SEPARATORS, '');
}

export const phone: Validator<string> = (value) => {
  const text = value.trim();
  if (text === '') return undefined;
  const digits = normalizePhone(text).replace('+', '').length;
  const valid =
    PHONE_CHARACTERS.test(text) &&
    digits >= ENQUIRY_LIMITS.phoneDigitsMin &&
    digits <= ENQUIRY_LIMITS.phoneDigitsMax;
  return valid ? undefined : ENQUIRY_MESSAGES.phoneInvalid;
};

/** Runs a validator on the trimmed text, because that is what gets sent. */
const trimmed =
  (validator: Validator<string>): Validator<string> =>
  (value, values) =>
    validator(value.trim(), values);

export const ENQUIRY_VALIDATION: ValidationSchema<EnquiryFormValues> = {
  name: [
    required(ENQUIRY_MESSAGES.nameRequired),
    trimmed(minLength(ENQUIRY_LIMITS.nameMin, ENQUIRY_MESSAGES.nameTooShort)),
    trimmed(maxLength(ENQUIRY_LIMITS.name)),
  ],
  email: [
    required(ENQUIRY_MESSAGES.emailRequired),
    trimmed(email(ENQUIRY_MESSAGES.emailInvalid)),
    trimmed(maxLength(ENQUIRY_LIMITS.email)),
  ],
  phone: [required(ENQUIRY_MESSAGES.phoneRequired), phone],
  school: [trimmed(maxLength(ENQUIRY_LIMITS.school))],
  enquiryType: [required(ENQUIRY_MESSAGES.typeRequired)],
  // `required` trims, so a message of only spaces or line breaks is rejected.
  message: [required(ENQUIRY_MESSAGES.messageRequired), trimmed(maxLength(ENQUIRY_LIMITS.message))],
  captchaToken: [required(ENQUIRY_MESSAGES.captchaRequired)],
};

/** Converts validated form values into the trimmed request; `null` if they are incomplete. */
export function toEnquiryRequest(values: EnquiryFormValues): EnquiryRequest | null {
  if (!values.enquiryType || values.captchaToken === '') return null;
  return {
    name: values.name.trim(),
    email: values.email.trim(),
    phone: normalizePhone(values.phone),
    school: values.school.trim() || null,
    enquiryType: values.enquiryType,
    message: values.message.trim(),
    captchaToken: values.captchaToken,
  };
}

/** Safe, visitor-facing copy for a failed submission. Never includes backend details. */
export function enquiryErrorMessage(error: unknown): string {
  const apiError = normalizeApiError(error);
  switch (apiError.kind) {
    case 'validation':
      return 'We could not accept your enquiry. Check your details, complete the security check again and resend.';
    case 'network':
    case 'timeout':
    case 'rateLimited':
    case 'server':
      return apiError.userMessage;
    default:
      return 'We could not send your enquiry. Please try again in a moment.';
  }
}
