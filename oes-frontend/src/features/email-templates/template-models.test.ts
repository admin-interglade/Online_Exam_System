import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type EmailTemplate } from '@/types/email';

import { DEFAULT_QUERY, hasFilters, readQuery, writeQuery } from './list-model';
import {
  EMPTY_TEMPLATE,
  saveFailure,
  templateServerErrors,
  toInput,
  toUpdate,
  valuesFromTemplate,
  wrapSelection,
} from './template-form-model';
import { activationIssues, validationProblems } from './template-labels';

const template = {
  id: 't-1',
  templateName: 'Payment receipt',
  eventType: 'PAYMENT_SUCCESS',
  language: 'en',
  version: 3,
  subject: 'Paid',
  htmlBody: '<p>{{studentName}}</p>',
  textBody: '{{studentName}}',
  latestVersionStatus: 'ACTIVE',
} as EmailTemplate;

describe('email template list model', () => {
  it('round-trips filters, sort and page through the URL', () => {
    const query = {
      ...DEFAULT_QUERY,
      q: 'receipt',
      eventType: 'PAYMENT_SUCCESS',
      language: 'hi',
      status: 'DRAFT' as const,
      page: 3,
      pageSize: 50,
      sort: { field: 'templateName' as const, direction: 'asc' as const },
    };
    expect(readQuery(writeQuery(query))).toEqual(query);
    expect(writeQuery(DEFAULT_QUERY).toString()).toBe('');
  });

  it('drops malformed parameters instead of sending them to the API', () => {
    const query = readQuery(
      new URLSearchParams('status=DELETED&eventType=a b&page=-2&pageSize=7&sort=-password'),
    );
    expect(query).toEqual(DEFAULT_QUERY);
    expect(hasFilters(query)).toBe(false);
  });
});

describe('email template form model', () => {
  it('never asks a save to activate, and continues an active version as a draft', () => {
    expect(valuesFromTemplate(template).status).toBe('DRAFT');
    expect(toUpdate(valuesFromTemplate(template), template)).toEqual({
      templateName: 'Payment receipt',
      subject: 'Paid',
      htmlBody: '<p>{{studentName}}</p>',
      textBody: '{{studentName}}',
      status: 'DRAFT',
      baseVersion: 3,
    });
    expect(toInput({ ...EMPTY_TEMPLATE, templateName: ' A ', subject: ' S ' })).toMatchObject({
      templateName: 'A',
      subject: 'S',
      status: 'DRAFT',
    });
  });

  it('inserts at the caret and wraps a selection', () => {
    expect(wrapSelection('Hello !', 6, 6, '{{name}}')).toEqual({
      value: 'Hello {{name}}!',
      caret: 14,
    });
    expect(wrapSelection('a bold b', 2, 6, '<strong>', '</strong>').value).toBe(
      'a <strong>bold</strong> b',
    );
    expect(wrapSelection('x', 99, 99, 'y').value).toBe('xy');
  });

  it('maps backend refusals to fields and plain messages', () => {
    const invalid = new ApiError('validation', {
      status: 400,
      fieldErrors: [
        { field: 'body.htmlBody', issue: 'Scripts are not allowed.' },
        { field: 'body.unknown', issue: 'ignored' },
      ],
    });
    expect(templateServerErrors(invalid)).toEqual({ htmlBody: 'Scripts are not allowed.' });
    const duplicate = new ApiError('conflict', { status: 409, code: 'EMAIL_TEMPLATE_EXISTS' });
    expect(templateServerErrors(duplicate).language).toMatch(/already exists/);
    expect(saveFailure(new ApiError('conflict', { status: 409 }))).toMatch(/Someone else saved/);
  });

  it('describes the placeholder findings the backend returned', () => {
    expect(
      validationProblems({
        valid: false,
        usedPlaceholders: [],
        unsupportedPlaceholders: ['coupon'],
        invalidPlaceholders: ['{{ bad name }}'],
        missingRequiredPlaceholders: [{ name: 'studentName', missingIn: ['htmlBody', 'textBody'] }],
      }),
    ).toEqual([
      'Not written as a placeholder: {{ bad name }}. Use the form {{name}}.',
      'Not available for this event: {{coupon}}.',
      'Required placeholder {{studentName}} is missing from the HTML body and the plain-text body.',
    ]);
    expect(
      activationIssues(
        new ApiError('validation', {
          status: 422,
          code: 'EMAIL_TEMPLATE_INVALID',
          fieldErrors: [{ field: 'template', issue: 'Unsupported placeholder: coupon' }],
        }),
      ),
    ).toEqual(['Unsupported placeholder: coupon']);
  });
});
