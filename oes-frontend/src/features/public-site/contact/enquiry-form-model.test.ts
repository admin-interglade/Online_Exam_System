import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { runValidators } from '@/utils/validators';

import {
  EMPTY_ENQUIRY_FORM,
  ENQUIRY_LIMITS,
  ENQUIRY_MESSAGES,
  ENQUIRY_VALIDATION,
  enquiryErrorMessage,
  type EnquiryFormValues,
  phone,
  toEnquiryRequest,
} from './enquiry-form-model';

const VALID: EnquiryFormValues = {
  name: '  Asha Rao ',
  email: ' asha@example.com ',
  phone: ' +91 98765-43210 ',
  school: '   ',
  enquiryType: 'SCHOOL',
  message: '  Please share the program details.\n',
  captchaToken: 'token-1',
};

function errorFor<K extends keyof EnquiryFormValues>(name: K, value: EnquiryFormValues[K]) {
  const values = { ...EMPTY_ENQUIRY_FORM, [name]: value };
  return runValidators(ENQUIRY_VALIDATION[name] ?? [], value, values);
}

describe('enquiry form validation', () => {
  it('requires every field except the school name', () => {
    expect(errorFor('name', '')).toBe(ENQUIRY_MESSAGES.nameRequired);
    expect(errorFor('email', '')).toBe(ENQUIRY_MESSAGES.emailRequired);
    expect(errorFor('phone', '')).toBe(ENQUIRY_MESSAGES.phoneRequired);
    expect(errorFor('enquiryType', null)).toBe(ENQUIRY_MESSAGES.typeRequired);
    expect(errorFor('message', '')).toBe(ENQUIRY_MESSAGES.messageRequired);
    expect(errorFor('captchaToken', '')).toBe(ENQUIRY_MESSAGES.captchaRequired);
    expect(errorFor('school', '')).toBeUndefined();
  });

  it('rejects a message that is only whitespace', () => {
    expect(errorFor('message', ' \n\t ')).toBe(ENQUIRY_MESSAGES.messageRequired);
  });

  it('checks the email format', () => {
    expect(errorFor('email', 'asha@example')).toBe(ENQUIRY_MESSAGES.emailInvalid);
    expect(errorFor('email', ' asha@example.com ')).toBeUndefined();
  });

  it('accepts common phone formats and rejects unreasonable ones', () => {
    for (const value of ['+919876543210', '98765 43210', '(022) 2345-6789', '+1 415.555.0100']) {
      expect(phone(value, {})).toBeUndefined();
    }
    for (const value of ['12345', 'call me', '+91 98765 4321x', '1234567890123456']) {
      expect(phone(value, {})).toBe(ENQUIRY_MESSAGES.phoneInvalid);
    }
  });

  it('measures maximum lengths on the trimmed text', () => {
    const longest = 'a'.repeat(ENQUIRY_LIMITS.message);
    expect(errorFor('message', `  ${longest}  `)).toBeUndefined();
    expect(errorFor('message', `${longest}a`)).toBeDefined();
    expect(errorFor('school', 'a'.repeat(ENQUIRY_LIMITS.school + 1))).toBeDefined();
  });
});

describe('toEnquiryRequest', () => {
  it('trims text, normalizes the phone number and drops a blank school', () => {
    expect(toEnquiryRequest(VALID)).toEqual({
      name: 'Asha Rao',
      email: 'asha@example.com',
      phone: '+919876543210',
      school: null,
      enquiryType: 'SCHOOL',
      message: 'Please share the program details.',
      captchaToken: 'token-1',
    });
  });

  it('builds nothing without an enquiry type or a CAPTCHA token', () => {
    expect(toEnquiryRequest({ ...VALID, enquiryType: null })).toBeNull();
    expect(toEnquiryRequest({ ...VALID, captchaToken: '' })).toBeNull();
  });
});

describe('enquiryErrorMessage', () => {
  it('never surfaces backend or internal error text', () => {
    const internal = new Error('duplicate key value violates unique constraint "contact_requests"');
    expect(enquiryErrorMessage(internal)).toBe(
      'We could not send your enquiry. Please try again in a moment.',
    );
    expect(enquiryErrorMessage(new ApiError('validation', { status: 422 }))).toContain(
      'security check',
    );
    expect(enquiryErrorMessage(new ApiError('rateLimited', { status: 429 }))).toContain(
      'Too many requests',
    );
  });
});
