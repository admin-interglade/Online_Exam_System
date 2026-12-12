import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import { parseUsableVersions } from './exam-template-service';

const ENTRY = {
  versionId: 'ver-1',
  templateId: 'tpl-1',
  version: 2,
  name: 'Junior Level 1',
  durationMinutes: 60,
  sectionCount: 7,
  totalQuestions: 35,
  publishedAt: '2026-12-01T10:10:00.000Z',
  examCount: 3,
};

describe('usable template versions parser', () => {
  it('reads the list inside the data envelope', () => {
    expect(parseUsableVersions({ data: [ENTRY] })).toEqual([ENTRY]);
    expect(parseUsableVersions({ data: [] })).toEqual([]);
  });

  it('keeps a missing publication time as null', () => {
    expect(
      parseUsableVersions({ data: [{ ...ENTRY, publishedAt: null }] })[0]?.publishedAt,
    ).toBeNull();
  });

  it('rejects an entry without a version id or with a bad count', () => {
    const { versionId: _versionId, ...withoutId } = ENTRY;
    expect(() => parseUsableVersions({ data: [withoutId] })).toThrow(ApiError);
    expect(() => parseUsableVersions({ data: [{ ...ENTRY, examCount: -1 }] })).toThrow(ApiError);
    expect(() => parseUsableVersions({ data: { items: [] } })).toThrow(ApiError);
  });
});
