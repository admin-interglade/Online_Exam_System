import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  cameraScanSupported,
  describeResultsFailure,
  extractQrToken,
  validateConfig,
  validateImportFile,
  validateReason,
  validateScore,
} from './level3-results-model';

describe('validateScore', () => {
  it('accepts numbers up to the maximum with two decimals', () => {
    expect(validateScore('82', 100)).toBeUndefined();
    expect(validateScore('82.5', 100)).toBeUndefined();
    expect(validateScore('100', 100)).toBeUndefined();
    expect(validateScore('0', 100)).toBeUndefined();
  });

  it('rejects empty, negative, non numeric, too precise and too high scores', () => {
    expect(validateScore('', 100)).toBeDefined();
    expect(validateScore('-1', 100)).toBeDefined();
    expect(validateScore('abc', 100)).toBeDefined();
    expect(validateScore('1.234', 100)).toBeDefined();
    expect(validateScore('100.5', 100)).toMatch(/more than 100/);
  });
});

describe('validateReason', () => {
  it('needs at least three characters', () => {
    expect(validateReason('ab')).toBeDefined();
    expect(validateReason('  ab  ')).toBeDefined();
    expect(validateReason('QR code unavailable')).toBeUndefined();
  });
});

describe('validateImportFile', () => {
  const file = (name: string, size: number) => new File([new Uint8Array(size)], name);
  it('accepts a small xlsx', () => {
    expect(validateImportFile(file('results.xlsx', 100))).toBeUndefined();
  });
  it('rejects other types, empty and oversized files', () => {
    expect(validateImportFile(file('results.csv', 100))).toMatch(/xlsx/);
    expect(validateImportFile(file('results.xlsx', 0))).toMatch(/empty/);
    expect(validateImportFile(file('results.xlsx', 5 * 1024 * 1024 + 1))).toMatch(/5 MB/);
  });
});

describe('extractQrToken', () => {
  it('takes the token from the verification link', () => {
    expect(extractQrToken('https://exam.example.com/admit-card/verify/v1.abc.def')).toBe(
      'v1.abc.def',
    );
    expect(extractQrToken('https://x.org/admit-card/verify/v1.a%2Bb.c?x=1#y')).toBe('v1.a+b.c');
  });
  it('accepts a bare token and trims it', () => {
    expect(extractQrToken('  v1.abc.def ')).toBe('v1.abc.def');
  });
});

describe('cameraScanSupported', () => {
  it('is false where the browser has no QR detector', () => {
    expect(cameraScanSupported()).toBe(false);
  });
});

describe('validateConfig', () => {
  const base = {
    maximumMarks: '100',
    qualifyingPercentage: '40',
    resultEntryOpensAt: '',
    resultEntryClosesAt: '',
    tieBreaker: 'NONE' as const,
    winnerCount: '3',
    runnerUpCount: '0',
    leaderboardVisibility: 'STUDENTS' as const,
    allowPartialImport: false,
    certificateTypes: 'QUALIFIED' as const,
  };
  it('accepts valid values', () => {
    expect(validateConfig(base)).toEqual({});
  });
  it('flags bad marks, percentage, counts and a window that closes before it opens', () => {
    const errors = validateConfig({
      ...base,
      maximumMarks: '0',
      qualifyingPercentage: '101',
      winnerCount: 'x',
      resultEntryOpensAt: '2026-12-20T10:00',
      resultEntryClosesAt: '2026-12-19T10:00',
    });
    expect(Object.keys(errors).sort()).toEqual(
      ['maximumMarks', 'qualifyingPercentage', 'resultEntryClosesAt', 'winnerCount'].sort(),
    );
  });
});

describe('describeResultsFailure', () => {
  const coded = (code: string, status = 409) => new ApiError('conflict', { status, code });
  it('words the contract codes', () => {
    expect(describeResultsFailure(coded('ATTENDANCE_ALREADY_MARKED'), 'scan').title).toBe(
      'Already checked in',
    );
    expect(describeResultsFailure(coded('RESULTS_INCOMPLETE'), 'finalize').title).toBe(
      'Some results are missing',
    );
    expect(describeResultsFailure(coded('IMPORT_HAS_ERRORS'), 'import').title).toBe(
      'The file has errors',
    );
  });
  it('never shows backend text for an unknown failure', () => {
    const result = describeResultsFailure(new ApiError('server', { status: 500 }), 'publish');
    expect(result.title).toBe('That did not work');
  });
});
