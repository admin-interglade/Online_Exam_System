import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { parseSchool } from '@/services/schools/school-parsers';

import { DEFAULT_LIST_QUERY, readListQuery, writeListQuery } from './list-model';
import { listPathFrom } from './paths';
import {
  adminServerErrors,
  EMPTY_ONBOARDING,
  onboardingValidation,
  schoolServerErrors,
  toCreateRequest,
  validateLogo,
} from './school-form-model';

const CODE_RULE = { code: { minLength: 3, maxLength: 20, pattern: '^[A-Z0-9][A-Z0-9-]{2,19}$' } };

describe('school list URL', () => {
  it('round-trips filters and drops defaults and invalid values', () => {
    const query = readListQuery(
      new URLSearchParams('q=north&status=DEACTIVATED&board=CBSE&sort=-code&page=3&pageSize=50'),
    );
    expect(query).toMatchObject({
      q: 'north',
      status: 'DEACTIVATED',
      board: 'CBSE',
      page: 3,
      pageSize: 50,
      sort: { field: 'code', direction: 'desc' },
    });
    expect(writeListQuery(query).toString()).toBe(
      'q=north&status=DEACTIVATED&board=CBSE&sort=-code&pageSize=50&page=3',
    );
    expect(readListQuery(new URLSearchParams('status=MAYBE&page=-2&pageSize=7&sort=evil'))).toEqual(
      DEFAULT_LIST_QUERY,
    );
    expect(writeListQuery(DEFAULT_LIST_QUERY).toString()).toBe('');
  });

  it('only returns to list URLs carried in navigation state', () => {
    expect(listPathFrom({ listSearch: '?q=a' })).toBe('/app/schools?q=a');
    expect(listPathFrom({ listSearch: '//evil.example' })).toBe('/app/schools');
    expect(listPathFrom(null)).toBe('/app/schools');
  });
});

describe('school form model', () => {
  it('requires the admin fields only while inviting', () => {
    const rules = onboardingValidation(CODE_RULE);
    const check = (field: keyof typeof rules, values: typeof EMPTY_ONBOARDING) =>
      rules[field]?.map((rule) => rule(values[field] as never, values)).find(Boolean);
    expect(check('adminEmail', EMPTY_ONBOARDING)).toBe("Enter the School Admin's email address.");
    expect(check('adminEmail', { ...EMPTY_ONBOARDING, inviteAdmin: false })).toBeUndefined();
    expect(check('code', { ...EMPTY_ONBOARDING, codeSource: 'MANUAL', code: '-x' })).toMatch(
      /letters, digits or hyphens/,
    );
    expect(check('phone', { ...EMPTY_ONBOARDING, phone: '12345' })).toBe(
      'Enter a phone number with 7–15 digits.',
    );
  });

  it('builds the create request with upper-case code and sorted numeric grades', () => {
    const request = toCreateRequest(
      { ...EMPTY_ONBOARDING, code: ' sch-x1 ', grades: ['10', '2'], board: 'CBSE', state: 'Goa' },
      'req-1',
    );
    expect(request).toMatchObject({ requestId: 'req-1', code: 'SCH-X1', grades: [2, 10] });
  });

  it('maps backend rejections to the right fields', () => {
    expect(
      schoolServerErrors(new ApiError('conflict', { status: 409, code: 'SCHOOL_CODE_TAKEN' })),
    ).toEqual({ code: expect.stringContaining('already uses this code') as string });
    expect(
      adminServerErrors(
        new ApiError('conflict', {
          status: 409,
          code: 'ACCOUNT_ALREADY_EXISTS',
          fieldErrors: [{ field: 'mobile', issue: 'An account already uses this mobile number.' }],
        }),
      ),
    ).toEqual({ adminMobile: 'An account already uses this mobile number.' });
  });

  it('checks the logo type and size before uploading', () => {
    const policy = { contentTypes: ['image/png' as const], maxBytes: 1000 };
    expect(validateLogo({ type: 'image/gif', size: 10 }, policy)).toBe('Choose a PNG image.');
    expect(validateLogo({ type: 'image/png', size: 2000 }, policy)).toMatch(/too large/);
    expect(validateLogo({ type: 'image/png', size: 10 }, policy)).toBeUndefined();
  });
});

describe('school parser', () => {
  it('never guesses a status it cannot read', () => {
    const data = {
      id: 's1',
      code: 'SCH-1',
      name: 'North',
      board: null,
      address: null,
      city: null,
      state: null,
      contactPerson: null,
      email: null,
      phone: null,
      logo: null,
      grades: [],
      status: 'ACTIVE',
      createdAt: '2026-12-03T06:00:00.000Z',
      updatedAt: '2026-12-03T06:00:00.000Z',
    };
    expect(parseSchool({ data }).status).toBe('ACTIVE');
    expect(() => parseSchool({ data: { ...data, status: 'MAYBE' } })).toThrow(ApiError);
    expect(() => parseSchool({ data: { ...data, grades: ['1'] } })).toThrow(ApiError);
  });
});
