import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it } from 'vitest';

import { normalizeApiError } from '@/services/api/api-error';
import {
  parseRegistrationOptions,
  parseRegistrationResult,
} from '@/services/registration/registration-parsers';
import { type RegistrationOptions } from '@/types/registration';
import { runValidators } from '@/utils/validators';

import {
  ageOn,
  buildRegistrationValidation,
  EMPTY_REGISTRATION_FORM,
  normalizeMobile,
  OTHER_SCHOOL,
  REGISTRATION_MESSAGES,
  registrationErrorMessage,
  type RegistrationFormValues,
  serverFieldErrors,
  toRegisterRequest,
  toSchoolOptions,
} from './registration-form-model';

const OPTIONS: RegistrationOptions = {
  schools: [{ id: 'school-1', name: 'Demo Public School', city: 'Pune' }],
  grades: [{ value: 6, label: 'Grade 6' }],
  genders: [{ value: 'FEMALE', label: 'Female' }],
  ageRange: { min: 4, max: 25 },
  passwordPolicy: { minLength: 12, maxLength: 128 },
};

const VALUES: RegistrationFormValues = {
  ...EMPTY_REGISTRATION_FORM,
  name: '  Asha Verma ',
  dateOfBirth: '2014-05-20',
  gender: 'FEMALE',
  grade: '6',
  schoolChoice: 'school-1',
  parentGuardianName: ' Rahul Verma',
  email: ' asha@example.com ',
  mobile: '+91 98765-43210',
  address: ' 12 Lake Road ',
  password: ' correct horse battery ',
  confirmPassword: ' correct horse battery ',
};

const config: InternalAxiosRequestConfig = {
  url: '/x',
  method: 'post',
  headers: new AxiosHeaders(),
};

function backendError(status: number, code: string, fields: string[]) {
  return normalizeApiError(
    new AxiosError('x', 'ERR_BAD_REQUEST', config, null, {
      status,
      statusText: '',
      headers: {},
      config,
      data: {
        error: {
          code,
          message: 'raw backend text',
          correlationId: 'c',
          details: fields.map((field) => ({ field: `body.${field}`, issue: 'raw issue' })),
        },
      },
    }),
  );
}

// K correlates the field with its validators' value type, which TypeScript needs here.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
function validate<K extends keyof RegistrationFormValues>(
  field: K,
  values: RegistrationFormValues,
) {
  const validators = buildRegistrationValidation(OPTIONS)[field] ?? [];
  return runValidators(validators, values[field], values);
}

describe('registration form model', () => {
  it('computes the displayed age from the date of birth', () => {
    expect(ageOn('2014-05-20', '2026-05-19')).toBe(11);
    expect(ageOn('2014-05-20', '2026-05-20')).toBe(12);
  });

  it('builds a trimmed request with a normalized mobile and an untouched password', () => {
    const request = toRegisterRequest(VALUES, OPTIONS);
    expect(request).toMatchObject({
      name: 'Asha Verma',
      grade: 6,
      gender: 'FEMALE',
      schoolId: 'school-1',
      schoolNameOther: null,
      parentGuardianName: 'Rahul Verma',
      email: 'asha@example.com',
      mobile: '+919876543210',
      address: '12 Lake Road',
      password: ' correct horse battery ',
    });
    expect(normalizeMobile(' (987) 654.3210 ')).toBe('9876543210');
  });

  it('sends a typed school name only for "not listed"', () => {
    const request = toRegisterRequest(
      { ...VALUES, schoolChoice: OTHER_SCHOOL, schoolNameOther: ' Hill View ' },
      OPTIONS,
    );
    expect(request).toMatchObject({ schoolId: null, schoolNameOther: 'Hill View' });
    expect(toSchoolOptions(OPTIONS).at(-1)).toEqual({
      value: OTHER_SCHOOL,
      label: 'My school is not listed',
    });
  });

  it('validates cross-field rules and backend-published limits', () => {
    expect(validate('confirmPassword', { ...VALUES, confirmPassword: 'different' })).toBe(
      REGISTRATION_MESSAGES.confirmMismatch,
    );
    expect(validate('password', { ...VALUES, password: 'short' })).toBe(
      REGISTRATION_MESSAGES.passwordTooShort(12),
    );
    expect(
      validate('schoolNameOther', { ...VALUES, schoolChoice: OTHER_SCHOOL, schoolNameOther: ' ' }),
    ).toBe(REGISTRATION_MESSAGES.schoolNameRequired);
    expect(validate('dateOfBirth', { ...VALUES, dateOfBirth: '1990-01-01' })).toBe(
      REGISTRATION_MESSAGES.ageOutOfRange(4, 25),
    );
    expect(validate('mobile', { ...VALUES, mobile: '12345' })).toBe(
      REGISTRATION_MESSAGES.mobileInvalid,
    );
  });

  it('maps duplicate and validation errors to our own copy, never the backend text', () => {
    const duplicate = backendError(409, 'CONFLICT', ['email', 'mobile']);
    expect(serverFieldErrors(duplicate, OPTIONS.ageRange)).toEqual({
      email: REGISTRATION_MESSAGES.emailTaken,
      mobile: REGISTRATION_MESSAGES.mobileTaken,
    });
    expect(registrationErrorMessage(duplicate)).not.toContain('raw');

    const invalid = backendError(400, 'VALIDATION_FAILED', ['schoolId', 'address']);
    expect(serverFieldErrors(invalid, OPTIONS.ageRange)).toEqual({
      schoolChoice: REGISTRATION_MESSAGES.schoolNotListed,
      address: REGISTRATION_MESSAGES.fieldRejected,
    });

    const closed = backendError(503, 'SERVICE_UNAVAILABLE', []);
    expect(registrationErrorMessage(closed)).toMatch(/not open yet/);
  });
});

describe('registration parsers', () => {
  it('reads the options envelope and drops unknown values', () => {
    const options = parseRegistrationOptions({
      data: {
        schools: [{ id: 's1', name: 'A', city: null, internal: 'x' }, { id: 's2' }],
        grades: [
          { value: 6, label: 'Grade 6' },
          { value: '7', label: 'Grade 7' },
        ],
        genders: [
          { value: 'FEMALE', label: 'Female' },
          { value: 'X', label: 'X' },
        ],
        ageRange: { min: 4, max: 25 },
        passwordPolicy: { minLength: 12, maxLength: 128 },
      },
    });
    expect(options.schools).toEqual([{ id: 's1', name: 'A', city: null }]);
    expect(options.grades).toEqual([{ value: 6, label: 'Grade 6' }]);
    expect(options.genders).toEqual([{ value: 'FEMALE', label: 'Female' }]);
    expect(() => parseRegistrationOptions({ schools: [] })).toThrow();
  });

  it('reads both category outcomes and rejects anything else', () => {
    expect(
      parseRegistrationResult({
        data: {
          accountId: 'a1',
          status: 'PENDING_PAYMENT',
          category: { status: 'ASSIGNED', id: 'c1', name: 'Middle' },
        },
      }).category,
    ).toEqual({ status: 'ASSIGNED', id: 'c1', name: 'Middle' });
    expect(
      parseRegistrationResult({
        data: {
          accountId: 'a1',
          status: 'PENDING_PAYMENT',
          category: { status: 'PENDING_REVIEW', id: null, name: null },
        },
      }).category.status,
    ).toBe('PENDING_REVIEW');
    expect(() =>
      parseRegistrationResult({ data: { accountId: 'a1', status: 'NEW', category: {} } }),
    ).toThrow();
  });
});
