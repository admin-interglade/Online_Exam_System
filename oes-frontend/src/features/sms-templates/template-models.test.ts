import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type SmsTemplate, type SmsValidation } from '@/types/messaging';

import {
  EMPTY_TEMPLATE,
  insertAt,
  isCheckable,
  saveFailure,
  templateServerErrors,
  toInput,
  toUpdate,
  valuesFromTemplate,
} from './template-form-model';
import {
  activationIssues,
  describeLength,
  statusChangeFailure,
  validationProblems,
} from './template-labels';

const validation: SmsValidation = {
  valid: false,
  characterCount: 161,
  encoding: 'GSM_7',
  segments: 2,
  usedPlaceholders: [],
  unsupportedPlaceholders: ['coupon'],
  invalidPlaceholders: ['{name}'],
  missingRequiredPlaceholders: ['otp'],
  dltValidation: { valid: false, message: null },
};

const template: SmsTemplate = {
  id: 't-1',
  templateName: 'Login OTP',
  eventType: 'LOGIN_OTP',
  eventLabel: 'Login OTP',
  language: 'en',
  languageLabel: 'English',
  version: 4,
  templateText: 'Your code is {{otp}}',
  dltTemplateId: '110716',
  dltApprovedText: null,
  status: 'ACTIVE',
  latestVersionStatus: 'ACTIVE',
  activeVersion: 4,
  createdBy: null,
  updatedBy: null,
  createdAt: '2026-12-07T06:00:00.000Z',
  updatedAt: '2026-12-07T06:00:00.000Z',
  validation: { ...validation, valid: true },
  placeholders: [],
};

describe('SMS template form model', () => {
  it('continues an active version as a draft and sends the loaded base version', () => {
    const values = valuesFromTemplate(template);
    expect(values.status).toBe('DRAFT');
    expect(valuesFromTemplate({ ...template, latestVersionStatus: 'INACTIVE' }).status).toBe(
      'INACTIVE',
    );
    expect(toUpdate({ ...values, dltTemplateId: '  ' }, template)).toEqual({
      templateName: 'Login OTP',
      templateText: 'Your code is {{otp}}',
      dltTemplateId: null,
      dltApprovedText: null,
      status: 'DRAFT',
      baseVersion: 4,
    });
  });

  it('builds a create request without an empty name', () => {
    expect(
      toInput({ ...EMPTY_TEMPLATE, eventType: 'LOGIN_OTP', language: 'en', templateText: 'Hi' }),
    ).toEqual({
      eventType: 'LOGIN_OTP',
      language: 'en',
      templateText: 'Hi',
      dltTemplateId: null,
      dltApprovedText: null,
      status: 'DRAFT',
    });
  });

  it('asks the backend to check only content it can accept', () => {
    const base = { ...EMPTY_TEMPLATE, eventType: 'LOGIN_OTP', templateText: 'Hi' };
    expect(isCheckable(base)).toBe(true);
    expect(isCheckable({ ...base, dltTemplateId: '110716' })).toBe(true);
    expect(isCheckable({ ...base, dltTemplateId: 'a b' })).toBe(false);
    expect(isCheckable({ ...base, templateText: '  ' })).toBe(false);
    expect(isCheckable({ ...base, eventType: null })).toBe(false);
  });

  it('inserts a placeholder at the selection', () => {
    expect(insertAt('Hello !', 6, 6, '{{name}}')).toEqual({ value: 'Hello {{name}}!', caret: 14 });
    expect(insertAt('abc', 1, 2, 'X')).toEqual({ value: 'aXc', caret: 2 });
    expect(insertAt('abc', 99, 99, 'X').value).toBe('abcX');
  });

  it('maps server errors to fields and plain messages', () => {
    const invalid = new ApiError('validation', {
      status: 400,
      code: 'VALIDATION_FAILED',
      fieldErrors: [
        { field: 'body.templateText', issue: 'Too long.' },
        { field: 'body.unknown', issue: 'Ignored.' },
      ],
    });
    expect(templateServerErrors(invalid)).toEqual({ templateText: 'Too long.' });
    expect(saveFailure(invalid)).toBe('Check the highlighted fields and try again.');

    const exists = new ApiError('conflict', { status: 409, code: 'SMS_TEMPLATE_EXISTS' });
    expect(templateServerErrors(exists).language).toMatch(/already exists/);
    expect(saveFailure(exists)).toMatch(/already exists/);
    expect(saveFailure(new ApiError('conflict', { status: 409 }))).toMatch(/Someone else saved/);
  });
});

describe('SMS template labels', () => {
  it('describes the length as the operator counts it', () => {
    expect(describeLength({ characterCount: 1, segments: 1, encoding: 'UNICODE' })).toBe(
      '1 character · 1 SMS part · Unicode (regional script or special characters)',
    );
    expect(describeLength(validation)).toMatch(/^161 characters · 2 SMS parts/);
  });

  it('lists every reason against activation', () => {
    expect(validationProblems(validation)).toEqual([
      'Not written as a placeholder: {name}. Use the form {{name}}.',
      'Not available for this event: {{coupon}}.',
      'Required but missing: {{otp}}.',
      'The DLT details do not match this template.',
    ]);
    expect(
      validationProblems({
        ...validation,
        unsupportedPlaceholders: [],
        invalidPlaceholders: [],
        missingRequiredPlaceholders: [],
        dltValidation: { valid: false, message: 'Enter the DLT template ID.' },
      }),
    ).toEqual(['Enter the DLT template ID.']);
  });

  it('explains a refused activation with the issues the backend listed', () => {
    const refused = new ApiError('validation', {
      status: 422,
      code: 'SMS_TEMPLATE_INVALID',
      fieldErrors: [{ field: 'templateText', issue: 'Required placeholder otp is missing.' }],
    });
    expect(statusChangeFailure(refused, true)).toMatch(/was not activated/);
    expect(activationIssues(refused)).toEqual(['Required placeholder otp is missing.']);
    expect(activationIssues(new ApiError('conflict', { status: 409 }))).toEqual([]);
    expect(statusChangeFailure(new ApiError('conflict', { status: 409 }), false)).toMatch(
      /No version of this template is active/,
    );
  });
});
