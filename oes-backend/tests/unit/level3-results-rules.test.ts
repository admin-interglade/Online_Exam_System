import { describe, expect, it } from 'vitest';

import {
  achievementLabel,
  attendancePercentage,
  canMarkWithoutCorrection,
  certificateNumber,
  compareForRank,
  type ImportContext,
  type ImportStudent,
  outcomeOf,
  percentageOf,
  type RankInput,
  rankStudents,
  type RawImportRow,
  scanWindowOpen,
  scoreProblem,
  shortName,
  validateImportRows,
  winnerTypeFor,
} from '../../src/modules/level3-results/level3-results.rules.js';

const student = (id: string, score: number, extra: Partial<RankInput> = {}): RankInput => ({
  studentId: id,
  score,
  level2Score: null,
  level2Rank: null,
  categoryId: null,
  schoolId: null,
  ...extra,
});

describe('Level 3 scores', () => {
  it('accepts marks inside 0..maximum with at most 2 decimals', () => {
    expect(scoreProblem(0, 100)).toBeNull();
    expect(scoreProblem(100, 100)).toBeNull();
    expect(scoreProblem(82.25, 100)).toBeNull();
  });

  it('rejects negative, too high, too precise and non-finite scores', () => {
    expect(scoreProblem(-1, 100)).toBe('Score cannot be below zero.');
    expect(scoreProblem(100.5, 100)).toBe('Score cannot exceed maximum marks.');
    expect(scoreProblem(82.255, 100)).toBe('Score can have at most 2 decimal places.');
    expect(scoreProblem(Number.NaN, 100)).toBe('Score must be a number.');
    expect(scoreProblem(Number.POSITIVE_INFINITY, 100)).toBe('Score must be a number.');
  });

  it('computes the percentage and the outcome', () => {
    expect(percentageOf(82, 100)).toBe(82);
    expect(percentageOf(33.3, 90)).toBe(37);
    expect(percentageOf(5, 0)).toBe(0);
    expect(outcomeOf(40, 40)).toBe('QUALIFIED');
    expect(outcomeOf(39.99, 40)).toBe('NOT_QUALIFIED');
  });
});

describe('Level 3 ranking', () => {
  it('ranks by score with shared (competition) ranks for ties', () => {
    const ranks = rankStudents(
      [student('a', 90), student('b', 95), student('c', 90), student('d', 70)],
      'NONE',
    );
    const by = Object.fromEntries(ranks.map((rank) => [rank.studentId, rank.rank]));
    expect(by).toEqual({ b: 1, a: 2, c: 2, d: 4 });
  });

  it('breaks ties with the Level 2 score or rank when configured', () => {
    const inputs = [
      student('a', 90, { level2Score: 70, level2Rank: 5 }),
      student('b', 90, { level2Score: 80, level2Rank: 9 }),
      student('c', 90, { level2Score: 80, level2Rank: 9 }),
    ];
    const byScore = Object.fromEntries(
      rankStudents(inputs, 'LEVEL2_SCORE').map((rank) => [rank.studentId, rank.rank]),
    );
    expect(byScore).toEqual({ b: 1, c: 1, a: 3 });
    const byRank = Object.fromEntries(
      rankStudents(inputs, 'LEVEL2_RANK').map((rank) => [rank.studentId, rank.rank]),
    );
    expect(byRank).toEqual({ a: 1, b: 2, c: 2 });
  });

  it('treats a missing Level 2 value as the worst and keeps NONE tied', () => {
    expect(
      compareForRank(student('a', 50, { level2Score: 10 }), student('b', 50), 'LEVEL2_SCORE'),
    ).toBeLessThan(0);
    expect(compareForRank(student('a', 50), student('b', 50), 'NONE')).toBe(0);
  });

  it('ranks inside the category and the school, leaving them null without one', () => {
    const ranks = rankStudents(
      [
        student('a', 90, { categoryId: 'c1', schoolId: 's1' }),
        student('b', 80, { categoryId: 'c1', schoolId: 's2' }),
        student('c', 70, { categoryId: 'c2', schoolId: 's1' }),
        student('d', 60),
      ],
      'NONE',
    );
    const get = (id: string) => ranks.find((rank) => rank.studentId === id);
    expect(get('a')).toMatchObject({ rank: 1, categoryRank: 1, schoolRank: 1 });
    expect(get('b')).toMatchObject({ rank: 2, categoryRank: 2, schoolRank: 1 });
    expect(get('c')).toMatchObject({ rank: 3, categoryRank: 1, schoolRank: 2 });
    expect(get('d')).toMatchObject({ rank: 4, categoryRank: null, schoolRank: null });
  });

  it('is deterministic whatever the input order', () => {
    const inputs = [student('a', 10), student('b', 30), student('c', 20), student('d', 30)];
    const forward = rankStudents(inputs, 'NONE');
    const reversed = rankStudents([...inputs].reverse(), 'NONE');
    const map = (rows: typeof forward) =>
      Object.fromEntries(rows.map((row) => [row.studentId, row.rank]));
    expect(map(forward)).toEqual(map(reversed));
  });

  it('assigns winner positions from the rank, sharing them on a tie', () => {
    expect(winnerTypeFor(1, 3, 0)).toBe('FIRST');
    expect(winnerTypeFor(2, 3, 0)).toBe('SECOND');
    expect(winnerTypeFor(3, 3, 0)).toBe('THIRD');
    expect(winnerTypeFor(4, 3, 0)).toBeNull();
    expect(winnerTypeFor(4, 3, 2)).toBe('RUNNER_UP');
    expect(winnerTypeFor(6, 3, 2)).toBeNull();
    expect(winnerTypeFor(2, 1, 0)).toBeNull();
    expect(winnerTypeFor(5, 5, 0)).toBe('RUNNER_UP');
    expect(winnerTypeFor(null, 3, 0)).toBeNull();
  });
});

describe('Level 3 attendance rules', () => {
  const reporting = new Date('2026-12-15T03:00:00Z');
  const end = new Date('2026-12-15T06:00:00Z');

  it('opens the scan window 2 hours before reporting until the slot ends', () => {
    const open = (iso: string) => scanWindowOpen({ reporting, end, now: new Date(iso) });
    expect(open('2026-12-15T00:59:00Z')).toBe(false);
    expect(open('2026-12-15T01:00:00Z')).toBe(true);
    expect(open('2026-12-15T06:00:00Z')).toBe(true);
    expect(open('2026-12-15T06:01:00Z')).toBe(false);
  });

  it('needs a correction to touch a finalized record or revert PRESENT to ABSENT', () => {
    expect(
      canMarkWithoutCorrection({ current: 'PENDING', next: 'PRESENT', finalized: false }),
    ).toBe(true);
    expect(canMarkWithoutCorrection({ current: 'ABSENT', next: 'PRESENT', finalized: false })).toBe(
      true,
    );
    expect(canMarkWithoutCorrection({ current: 'PRESENT', next: 'ABSENT', finalized: false })).toBe(
      false,
    );
    expect(canMarkWithoutCorrection({ current: 'PENDING', next: 'PRESENT', finalized: true })).toBe(
      false,
    );
  });

  it('computes the attendance percentage', () => {
    expect(attendancePercentage(137, 150)).toBe(91.33);
    expect(attendancePercentage(0, 0)).toBe(0);
  });
});

describe('Level 3 certificates and names', () => {
  it('numbers certificates and labels achievements', () => {
    expect(certificateNumber(2026, 42)).toBe('L3-CERT-2026-000042');
    expect(achievementLabel({ type: 'WINNER', winnerType: 'FIRST' })).toBe('First Position');
    expect(achievementLabel({ type: 'QUALIFIED', winnerType: null })).toBe('Qualified');
    expect(achievementLabel({ type: 'PARTICIPATION', winnerType: null })).toBe('Participation');
  });

  it('shortens names for public screens', () => {
    expect(shortName('Asha Rao')).toBe('Asha R.');
    expect(shortName('Asha Kumari Rao')).toBe('Asha R.');
    expect(shortName('Asha')).toBe('Asha');
    expect(shortName('  ')).toBe('');
  });
});

describe('Level 3 import validation', () => {
  const people = (
    entries: readonly [string, Partial<ImportStudent>][],
  ): ReadonlyMap<string, ImportStudent> =>
    new Map(
      entries.map(([roll, extra]) => [
        roll,
        {
          studentId: `student-${roll}`,
          allocationId: `allocation-${roll}`,
          applicationNumber: `APP-${roll}`,
          attendance: 'PRESENT' as const,
          resultStatus: null,
          ...extra,
        },
      ]),
    );
  const context = (overrides: Partial<ImportContext> = {}): ImportContext => ({
    maximumMarks: 100,
    students: people([
      ['L3-00001', {}],
      ['L3-00002', {}],
      ['L3-00003', { attendance: 'ABSENT' }],
      ['L3-00004', { resultStatus: 'FINALIZED' }],
      ['L3-00005', { resultStatus: 'DRAFT' }],
    ]),
    entryOpen: true,
    ...overrides,
  });
  const row = (
    row: number,
    roll: string,
    score: string,
    extra: Partial<RawImportRow> = {},
  ): RawImportRow => ({
    row,
    roll,
    application: `APP-${roll}`,
    score,
    remarks: '',
    formulaIn: [],
    ...extra,
  });

  it('accepts valid rows and trims and normalizes roll numbers', () => {
    const result = validateImportRows(
      [
        row(2, ' l3-00001 ', '82', { application: ' app-l3-00001 ' }),
        row(3, 'L3-00002', '90.5', { remarks: ' good ' }),
      ],
      context(),
    );
    expect(result.errors).toEqual([]);
    expect(result.invalidRows).toBe(0);
    expect(result.valid).toEqual([
      {
        row: 2,
        studentId: 'student-L3-00001',
        allocationId: 'allocation-L3-00001',
        score: 82,
        remarks: null,
      },
      {
        row: 3,
        studentId: 'student-L3-00002',
        allocationId: 'allocation-L3-00002',
        score: 90.5,
        remarks: 'good',
      },
    ]);
  });

  it('reports a row-level error for each problem and keeps the other rows valid', () => {
    const result = validateImportRows(
      [
        row(2, 'L3-00001', '110'),
        row(3, 'L3-00999', '50'),
        row(4, 'L3-00003', '50'),
        row(5, 'L3-00004', '50'),
        row(6, 'L3-00002', 'abc'),
        row(7, 'L3-00005', '75'),
      ],
      context(),
    );
    const messages = (rowNumber: number) =>
      result.errors.filter((error) => error.row === rowNumber).map((error) => error.message);
    expect(messages(2)).toEqual(['Score cannot exceed maximum marks.']);
    expect(messages(3)).toEqual(['Student is not allocated to this Level 3 exam.']);
    expect(messages(4)).toEqual(['Student was not marked present.']);
    expect(messages(5)).toEqual(['The result is already finalized and cannot be overwritten.']);
    expect(messages(6)).toEqual(['Score must be a number.']);
    expect(result.valid.map((valid) => valid.row)).toEqual([7]);
    expect(result.invalidRows).toBe(5);
    expect(result.errors.find((error) => error.row === 2)).toMatchObject({
      field: 'Score',
      value: '110',
    });
  });

  it('rejects every row of a duplicate roll or application number', () => {
    const result = validateImportRows(
      [
        row(2, 'L3-00001', '10'),
        row(3, 'L3-00001', '20'),
        row(4, 'L3-00002', '30', { application: 'APP-L3-00001' }),
      ],
      context(),
    );
    expect(result.valid).toEqual([]);
    expect(
      result.errors.filter((error) => error.message.startsWith('Duplicate roll')).map((e) => e.row),
    ).toEqual([2, 3]);
    expect(
      result.errors.some(
        (error) => error.row === 4 && error.message.startsWith('Duplicate application'),
      ),
    ).toBe(true);
  });

  it('requires matching identity, a score and flags formulas and the closed window', () => {
    const result = validateImportRows(
      [
        row(2, 'L3-00001', '10', { application: 'APP-OTHER' }),
        row(3, 'L3-00002', ''),
        row(4, '', '10', { application: '' }),
        row(5, 'L3-00001', '', { formulaIn: ['Score'] }),
      ],
      context({ entryOpen: false }),
    );
    const all = result.errors.map((error) => error.message);
    expect(all).toContain('Application Number does not match the roll number.');
    expect(all).toContain('Score is required.');
    expect(all).toContain('Roll Number is required.');
    expect(all).toContain('Application Number is required.');
    expect(all).toContain('Formulas are not allowed. Enter the plain value.');
    expect(all).toContain('The result entry window is closed.');
    expect(result.valid).toEqual([]);
  });

  it('rejects scores with more than 2 decimals and over-long remarks', () => {
    const result = validateImportRows(
      [row(2, 'L3-00001', '10.123'), row(3, 'L3-00002', '10', { remarks: 'x'.repeat(501) })],
      context(),
    );
    expect(result.errors.map((error) => error.message)).toEqual([
      'Score can have at most 2 decimal places.',
      'Remarks can have at most 500 characters.',
    ]);
  });
});
