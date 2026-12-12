import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseAttendancePage,
  parseAttendanceSummary,
  parseCertificateVerification,
  parseLeaderboard,
  parseRankingPage,
  parseResultImport,
  parseResultPage,
  parseScanResult,
  parseStudentResult,
} from './level3-results-parsers';

const PAGE = { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 };

const ATTENDANCE = {
  allocationId: 'a1',
  studentId: 's1',
  rollNumber: 'L3-00125',
  studentName: 'Asha Rao',
  schoolName: 'ABC School',
  attendanceStatus: 'PRESENT',
  checkInTime: '2026-12-15T08:42:10Z',
  method: 'QR_SCAN',
};

const RESULT = {
  studentId: 's1',
  rollNumber: 'L3-00125',
  studentName: 'Asha Rao',
  attendanceStatus: 'PRESENT',
  maximumMarks: 100,
  score: 82.5,
  percentage: 82.5,
  resultStatus: 'DRAFT',
  resultId: 'r1',
  version: 1,
};

describe('attendance parsers', () => {
  it('reads the summary', () => {
    expect(
      parseAttendanceSummary({
        data: {
          totalAllocated: 150,
          present: 137,
          absent: 10,
          pending: 3,
          attendancePercentage: 91.33,
        },
      }),
    ).toEqual({
      totalAllocated: 150,
      present: 137,
      absent: 10,
      pending: 3,
      attendancePercentage: 91.33,
      finalized: false,
    });
  });

  it('reads the list with pagination inside data', () => {
    const page = parseAttendancePage({ data: { items: [ATTENDANCE], pagination: PAGE } });
    expect(page.items[0]).toMatchObject({
      rollNumber: 'L3-00125',
      method: 'QR_SCAN',
      finalized: false,
    });
    expect(page.page.totalItems).toBe(1);
  });

  it('rejects a row without a roll number or with an unknown status', () => {
    expect(() =>
      parseAttendancePage({
        data: { items: [{ ...ATTENDANCE, rollNumber: '' }], pagination: PAGE },
      }),
    ).toThrow(ApiError);
    expect(() =>
      parseAttendancePage({
        data: { items: [{ ...ATTENDANCE, attendanceStatus: 'LATE' }], pagination: PAGE },
      }),
    ).toThrow(ApiError);
  });

  it('reads a scan result', () => {
    const scan = parseScanResult({
      data: {
        studentId: 's1',
        studentName: 'Asha Rao',
        rollNumber: 'L3-00125',
        schoolName: null,
        attendanceStatus: 'PRESENT',
        checkInTime: '2026-12-15T08:42:10Z',
        method: 'QR_SCAN',
      },
    });
    expect(scan.method).toBe('QR_SCAN');
    expect(scan.schoolName).toBeNull();
  });
});

describe('result parsers', () => {
  const summary = {
    eligible: 3,
    entered: 1,
    pending: 2,
    finalized: 0,
    published: 0,
    rankingStatus: 'NOT_CALCULATED',
  };

  it('keeps decimal scores and an empty score as null', () => {
    const page = parseResultPage({
      data: {
        items: [
          RESULT,
          { ...RESULT, studentId: 's2', score: null, percentage: null, resultStatus: 'PENDING' },
        ],
        pagination: PAGE,
        summary,
      },
    });
    expect(page.items[0]?.score).toBe(82.5);
    expect(page.items[1]?.score).toBeNull();
    expect(page.summary.rankingStatus).toBe('NOT_CALCULATED');
  });

  it('rejects a missing summary', () => {
    expect(() => parseResultPage({ data: { items: [], pagination: PAGE } })).toThrow(ApiError);
  });
});

describe('import parser', () => {
  it('reads counts and row errors', () => {
    const result = parseResultImport({
      data: {
        importId: 'i1',
        status: 'VALIDATION_COMPLETED',
        totalRows: 150,
        validRows: 145,
        invalidRows: 5,
        errors: [
          { row: 17, field: 'Score', value: 110, message: 'Score cannot exceed maximum marks.' },
          { row: 31, field: 'Roll Number', value: null, message: 'Not allocated.' },
        ],
      },
    });
    expect(result.invalidRows).toBe(5);
    expect(result.errors[0]).toMatchObject({ row: 17, value: '110' });
    expect(result.errors[1]?.value).toBeNull();
  });

  it('accepts the upload response without an error list', () => {
    const result = parseResultImport({
      data: {
        importId: 'i1',
        status: 'VALIDATION_COMPLETED',
        totalRows: 2,
        validRows: 2,
        invalidRows: 0,
      },
    });
    expect(result.errors).toEqual([]);
  });

  it('rejects an unknown status', () => {
    expect(() =>
      parseResultImport({
        data: { importId: 'i1', status: 'DONE', totalRows: 1, validRows: 1, invalidRows: 0 },
      }),
    ).toThrow(ApiError);
  });
});

describe('ranking and leaderboard parsers', () => {
  it('reads rankings with category and winner', () => {
    const page = parseRankingPage({
      data: {
        items: [
          {
            rank: 1,
            categoryRank: 1,
            schoolRank: 1,
            studentId: 's1',
            studentName: 'Asha Rao',
            rollNumber: 'L3-00125',
            score: 92,
            maximumMarks: 100,
            percentage: 92,
            result: 'QUALIFIED',
            winnerType: 'FIRST',
          },
        ],
        pagination: PAGE,
        summary: {
          ranked: 1,
          qualified: 1,
          rankingVersion: 2,
          calculatedAt: '2026-12-20T10:00:00Z',
          status: 'CALCULATED',
        },
      },
    });
    expect(page.items[0]).toMatchObject({ rank: 1, winnerType: 'FIRST', result: 'QUALIFIED' });
    expect(page.summary.status).toBe('CALCULATED');
  });

  it('reads the leaderboard', () => {
    const board = parseLeaderboard({
      data: {
        items: [{ rank: 1, studentName: 'Asha R.', schoolName: null, score: 92, winnerType: null }],
        pagination: PAGE,
      },
    });
    expect(board.items[0]?.studentName).toBe('Asha R.');
  });
});

describe('student result and certificate verification', () => {
  it('reads the not-published message', () => {
    expect(
      parseStudentResult({
        data: {
          published: false,
          message: 'Results will be available after official publication.',
        },
      }),
    ).toEqual({
      published: false,
      message: 'Results will be available after official publication.',
    });
  });

  it('falls back to the standard message when none is sent', () => {
    const result = parseStudentResult({ data: { published: false } });
    expect(result.published).toBe(false);
  });

  it('reads a published result', () => {
    const result = parseStudentResult({
      data: {
        published: true,
        examName: 'Level 3 Final Exam',
        rollNumber: 'L3-00125',
        score: 92,
        maximumMarks: 100,
        percentage: 92,
        rank: 1,
        result: 'QUALIFIED',
        winnerType: 'FIRST',
        certificateAvailable: true,
      },
    });
    expect(result).toMatchObject({
      published: true,
      rank: 1,
      certificateAvailable: true,
      examId: null,
    });
  });

  it('rejects a published result without a score block', () => {
    expect(() => parseStudentResult({ data: { published: true, examName: 'x' } })).toThrow(
      ApiError,
    );
  });

  it('reads an invalid certificate with no personal data', () => {
    const result = parseCertificateVerification({ data: { valid: false, status: 'INVALID' } });
    expect(result).toMatchObject({ valid: false, studentName: null });
  });
});
