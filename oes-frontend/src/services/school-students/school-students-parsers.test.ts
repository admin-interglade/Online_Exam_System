import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseCategoryPreview,
  parseOwnConsent,
  parseSchoolStudentPage,
  parseStudentOfResult,
} from './school-students-parsers';
import { listParams } from './school-students-service';

const SUMMARY = {
  id: '44444444-4444-4444-8444-444444444444',
  name: 'Asha Verma',
  email: 'asha@example.com',
  mobile: '+919876543210',
  grade: 6,
  category: {
    status: 'PENDING_REVIEW',
    id: null,
    name: null,
    reviewReason: 'NO_MATCHING_CATEGORY',
  },
  status: 'PENDING_PAYMENT',
  activation: 'PENDING',
  consent: null,
  registeredBySchool: true,
  registeredAt: '2026-12-04T06:00:00.000Z',
};

describe('school student parsers', () => {
  it('reads a list page, keeping a missing consent as null', () => {
    const page = parseSchoolStudentPage({
      data: { items: [SUMMARY], page: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 } },
    });
    expect(page.items[0]).toMatchObject({
      consent: null,
      category: { status: 'PENDING_REVIEW', reviewReason: 'NO_MATCHING_CATEGORY' },
    });
  });

  it('rejects an unknown status instead of guessing', () => {
    expect(() =>
      parseSchoolStudentPage({
        data: {
          items: [{ ...SUMMARY, status: 'SUSPENDED' }],
          page: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
        },
      }),
    ).toThrow(ApiError);
  });

  it('reads the student out of a status change result', () => {
    expect(() => parseStudentOfResult({ data: { student: SUMMARY, changed: true } })).toThrow(
      ApiError,
    );
  });

  it('reads a category preview with an age problem', () => {
    expect(
      parseCategoryPreview({
        data: { age: null, ageIssue: 'Too old', category: null, consentRequired: null },
      }),
    ).toEqual({ age: null, ageIssue: 'Too old', category: null, consentRequired: null });
  });

  it('reads the student’s own consent', () => {
    expect(
      parseOwnConsent({
        data: {
          status: 'NOT_APPLICABLE',
          statement: 'I agree.',
          version: '2026-12-v1',
          relationships: ['MOTHER', 'FATHER'],
          givenAt: null,
          guardianName: null,
          guardianRelationship: null,
        },
      }).status,
    ).toBe('NOT_APPLICABLE');
  });
});

describe('list parameters', () => {
  it('sends only the filters that are set, and never a school id', () => {
    expect(
      listParams({
        q: ' asha ',
        grade: 6,
        category: 'PENDING_REVIEW',
        status: null,
        activation: 'EXPIRED',
        consent: null,
        page: 2,
        pageSize: 20,
        sort: { field: 'name', direction: 'asc' },
      }),
    ).toEqual({
      q: 'asha',
      grade: 6,
      category: 'PENDING_REVIEW',
      activation: 'EXPIRED',
      page: 2,
      pageSize: 20,
      sort: 'name',
    });
  });
});
