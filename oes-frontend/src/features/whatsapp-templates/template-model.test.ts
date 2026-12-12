import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type WhatsappEventType, type WhatsappTemplate } from '@/types/messaging';

import {
  hasProblems,
  mappingFailure,
  mappingFrom,
  mappingProblems,
  syncFailure,
  toMapping,
  variableToken,
} from './template-model';

const template: WhatsappTemplate = {
  templateId: 'w-1',
  templateName: 'exam_reminder',
  language: 'en',
  languageLabel: 'English',
  body: 'Hi {{1}}, your exam is on {{2}}',
  variableCount: 2,
  approvalStatus: 'APPROVED',
  listedByProvider: true,
  eventType: 'EXAM_REMINDER',
  eventLabel: 'Exam reminder',
  variables: ['studentName'],
  isActive: false,
  activationBlockers: [],
  syncedAt: '2026-12-07T06:00:00.000Z',
  updatedAt: '2026-12-07T06:00:00.000Z',
};
const event: WhatsappEventType = {
  code: 'EXAM_REMINDER',
  label: 'Exam reminder',
  placeholders: [
    { name: 'studentName', description: '', required: true },
    { name: 'examDate', description: '', required: true },
  ],
};

describe('WhatsApp template mapping', () => {
  it('pads the stored mapping to the template variables', () => {
    expect(variableToken(0)).toBe('{{1}}');
    expect(mappingFrom(template)).toEqual({
      eventType: 'EXAM_REMINDER',
      variables: ['studentName', null],
      isActive: false,
    });
  });

  it('flags missing and unknown variables before the request', () => {
    const values = mappingFrom(template);
    const problems = mappingProblems(values, event);
    expect(problems.variables).toEqual([undefined, 'Choose the value for this variable.']);
    expect(hasProblems(problems)).toBe(true);

    const complete = { ...values, variables: ['studentName', 'examDate'], isActive: true };
    expect(hasProblems(mappingProblems(complete, event))).toBe(false);
    expect(
      mappingProblems({ ...complete, variables: ['coupon', 'examDate'] }, event).variables[0],
    ).toBe('Not supplied by this event type.');
    expect(mappingProblems({ ...complete, eventType: null }, undefined).eventType).toMatch(
      /Choose the event type/,
    );
  });

  it('never sends a half mapping and never an approval status', () => {
    expect(toMapping(mappingFrom(template))).toEqual({
      eventType: 'EXAM_REMINDER',
      variables: [],
      isActive: false,
    });
    const mapping = toMapping({
      eventType: 'EXAM_REMINDER',
      variables: ['studentName', 'examDate'],
      isActive: true,
    });
    expect(Object.keys(mapping).sort()).toEqual(['eventType', 'isActive', 'variables']);
  });

  it('explains refusals', () => {
    const refused = new ApiError('validation', {
      status: 400,
      fieldErrors: [{ field: 'body.isActive', issue: 'The provider has not approved it.' }],
    });
    expect(mappingFailure(refused)).toEqual({
      message: 'The server did not accept this mapping.',
      issues: ['The provider has not approved it.'],
    });
    const unavailable = new ApiError('conflict', { status: 409, code: 'CHANNEL_UNAVAILABLE' });
    expect(mappingFailure(unavailable).message).toMatch(/not available/);
    expect(syncFailure(unavailable)).toMatch(/not available/);
    expect(syncFailure(new ApiError('server', { status: 502 }))).toMatch(/could not be refreshed/);
  });
});
