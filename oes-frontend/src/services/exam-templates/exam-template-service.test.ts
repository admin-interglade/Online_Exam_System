import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseUsableVersions,
  readProctoringPolicy,
  readResumePolicy,
} from './exam-template-service';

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

describe('resume policy parser', () => {
  const policy = {
    enabled: true,
    maxResumes: 3,
    allowNewTabResume: false,
    allowBrowserRestart: true,
    timerContinuesWhileOffline: true,
  };

  it('reads a policy and treats a missing one as "none set on the template"', () => {
    expect(readResumePolicy(policy)).toEqual(policy);
    expect(readResumePolicy(null)).toBeNull();
    expect(readResumePolicy(undefined)).toBeNull();
  });

  it('always keeps the timer running, whatever the server says', () => {
    expect(readResumePolicy({ ...policy, timerContinuesWhileOffline: false })).toMatchObject({
      timerContinuesWhileOffline: true,
    });
  });

  it('rejects a policy with a missing or negative limit', () => {
    expect(() => readResumePolicy({ ...policy, maxResumes: -1 })).toThrow();
    expect(() => readResumePolicy({ ...policy, maxResumes: undefined })).toThrow();
  });
});

describe('proctoring policy parser', () => {
  const policy = { enabled: true, maxViolations: 5, flagAfter: 3, action: 'FORCE_SUBMIT' };

  it('reads a policy and treats a missing one as "none set on the template"', () => {
    expect(readProctoringPolicy(policy)).toEqual(policy);
    expect(readProctoringPolicy(null)).toBeNull();
    expect(readProctoringPolicy(undefined)).toBeNull();
  });

  it('rejects an unknown action or a missing limit', () => {
    expect(() => readProctoringPolicy({ ...policy, action: 'TERMINATE' })).toThrow();
    expect(() => readProctoringPolicy({ ...policy, maxViolations: undefined })).toThrow();
  });
});
