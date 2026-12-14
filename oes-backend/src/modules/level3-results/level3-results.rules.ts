import type {
  AttendanceStatus,
  FinalResult,
  ImportError,
  ImportRow,
  TieBreaker,
  WinnerType,
} from './level3-results.tables.js';

/**
 * Pure rules of Level 3 results (docs/level3-results-api.md): score checks, percentage, ranking
 * with ties, winner positions, the scan window and the Excel import row checks. Nothing here
 * reads the database or the clock, so every rule is unit tested.
 */

export const DEFAULT_QUALIFYING_PERCENTAGE = 40;
export const IMPORT_MAX_ROWS = 5000;
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const SCAN_LEAD_MINUTES = 120;

// ==============================================================================================
// Scores
// ==============================================================================================

export const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

export function percentageOf(score: number, maximumMarks: number): number {
  return maximumMarks > 0 ? round2((score / maximumMarks) * 100) : 0;
}

/** The first problem of a score, or null when it is a valid mark for `maximumMarks`. */
export function scoreProblem(score: number, maximumMarks: number): string | null {
  if (!Number.isFinite(score)) return 'Score must be a number.';
  if (score < 0) return 'Score cannot be below zero.';
  if (score > maximumMarks) return 'Score cannot exceed maximum marks.';
  if (Math.abs(score * 100 - Math.round(score * 100)) > 1e-6) {
    return 'Score can have at most 2 decimal places.';
  }
  return null;
}

/** The outcome of a present student with a score. */
export function outcomeOf(percentage: number, qualifyingPercentage: number): FinalResult {
  return percentage >= qualifyingPercentage ? 'QUALIFIED' : 'NOT_QUALIFIED';
}

// ==============================================================================================
// Ranking
// ==============================================================================================

export interface RankInput {
  readonly studentId: string;
  readonly score: number;
  readonly level2Score: number | null;
  readonly level2Rank: number | null;
  readonly categoryId: string | null;
  readonly schoolId: string | null;
}

export interface RankOutput {
  readonly studentId: string;
  readonly rank: number;
  readonly categoryRank: number | null;
  readonly schoolRank: number | null;
}

/** Compares two students; negative when `a` ranks above `b`. 0 means a tie (shared rank). */
export function compareForRank(a: RankInput, b: RankInput, tieBreaker: TieBreaker): number {
  if (a.score !== b.score) return b.score - a.score;
  if (tieBreaker === 'LEVEL2_SCORE') {
    const left = a.level2Score ?? Number.NEGATIVE_INFINITY;
    const right = b.level2Score ?? Number.NEGATIVE_INFINITY;
    return left === right ? 0 : right - left;
  }
  if (tieBreaker === 'LEVEL2_RANK') {
    const left = a.level2Rank ?? Number.POSITIVE_INFINITY;
    const right = b.level2Rank ?? Number.POSITIVE_INFINITY;
    return left === right ? 0 : left - right;
  }
  return 0;
}

/**
 * Competition ranking (1, 1, 3): a student's rank is 1 + the number of students ranked strictly
 * above them. The category rank is the same within the student's category and the school rank
 * within their school (null without a category or school).
 */
export function rankStudents(inputs: readonly RankInput[], tieBreaker: TieBreaker): RankOutput[] {
  const groupBy = (key: 'categoryId' | 'schoolId') => {
    const groups = new Map<string, RankInput[]>();
    for (const student of inputs) {
      const id = student[key];
      if (id === null) continue;
      const members = groups.get(id) ?? [];
      members.push(student);
      groups.set(id, members);
    }
    const ranks = new Map<string, number>();
    for (const members of groups.values()) {
      for (const [id, rank] of rankedFast(members, tieBreaker)) ranks.set(id, rank);
    }
    return ranks;
  };
  const overall = rankedFast(inputs, tieBreaker);
  const category = groupBy('categoryId');
  const school = groupBy('schoolId');
  return inputs
    .map((student) => ({
      studentId: student.studentId,
      rank: overall.get(student.studentId) ?? 0,
      categoryRank: category.get(student.studentId) ?? null,
      schoolRank: school.get(student.studentId) ?? null,
    }))
    .sort((a, b) => a.rank - b.rank);
}

/** The overall ranks in O(n log n): sort once, then share the rank across equal neighbours. */
function rankedFast(inputs: readonly RankInput[], tieBreaker: TieBreaker): Map<string, number> {
  const sorted = [...inputs].sort((a, b) => compareForRank(a, b, tieBreaker));
  const ranks = new Map<string, number>();
  let rank = 0;
  for (const [index, student] of sorted.entries()) {
    const previous = sorted[index - 1];
    if (!previous || compareForRank(previous, student, tieBreaker) !== 0) rank = index + 1;
    ranks.set(student.studentId, rank);
  }
  return ranks;
}

const NAMED: readonly WinnerType[] = ['FIRST', 'SECOND', 'THIRD'];

/**
 * Winner positions by overall rank: ranks 1 to `winnerCount` are FIRST, SECOND, THIRD (ranks
 * above 3 inside the winner count are RUNNER_UP), then the next `runnerUpCount` ranks are
 * RUNNER_UP. Students with a shared rank share the position.
 */
export function winnerTypeFor(
  rank: number | null,
  winnerCount: number,
  runnerUpCount: number,
): WinnerType | null {
  if (rank === null || rank < 1) return null;
  if (rank <= winnerCount) return NAMED[rank - 1] ?? 'RUNNER_UP';
  if (rank <= winnerCount + runnerUpCount) return 'RUNNER_UP';
  return null;
}

// ==============================================================================================
// Attendance
// ==============================================================================================

/** The QR scan is accepted from 2 hours before reporting until the slot ends. */
export function scanWindowOpen(input: { reporting: Date; end: Date; now: Date }): boolean {
  const opens = input.reporting.getTime() - SCAN_LEAD_MINUTES * 60_000;
  return input.now.getTime() >= opens && input.now.getTime() <= input.end.getTime();
}

/** What the summary shows: attendance as a percentage of the allocated students. */
export function attendancePercentage(present: number, totalAllocated: number): number {
  return totalAllocated === 0 ? 0 : round2((present / totalAllocated) * 100);
}

export function canMarkWithoutCorrection(input: {
  current: AttendanceStatus;
  next: 'PRESENT' | 'ABSENT';
  finalized: boolean;
}): boolean {
  if (input.finalized) return false;
  // A valid PRESENT record is only reverted through the correction workflow.
  return !(input.current === 'PRESENT' && input.next === 'ABSENT');
}

// ==============================================================================================
// Certificates
// ==============================================================================================

export function certificateNumber(year: number, sequence: number): string {
  return `L3-CERT-${String(year)}-${String(sequence).padStart(6, '0')}`;
}

export function achievementLabel(input: {
  type: 'WINNER' | 'QUALIFIED' | 'PARTICIPATION';
  winnerType: WinnerType | null;
}): string {
  if (input.type === 'WINNER') {
    const place: Record<WinnerType, string> = {
      FIRST: 'First Position',
      SECOND: 'Second Position',
      THIRD: 'Third Position',
      RUNNER_UP: 'Runner-up',
    };
    return input.winnerType ? place[input.winnerType] : 'Winner';
  }
  return input.type === 'QUALIFIED' ? 'Qualified' : 'Participation';
}

/** "Asha Rao" becomes "Asha R."; one word is kept; used for public screens. */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  return last ? `${first} ${last.charAt(0).toUpperCase()}.` : first;
}

// ==============================================================================================
// Excel import
// ==============================================================================================

export const IMPORT_COLUMNS = {
  roll: 'Roll Number',
  application: 'Application Number',
  score: 'Score',
  remarks: 'Remarks',
} as const;

export interface RawImportRow {
  readonly row: number;
  readonly roll: string;
  readonly application: string;
  readonly score: string;
  readonly remarks: string;
  /** A cell held a formula: formulas are never evaluated or trusted. */
  readonly formulaIn: readonly string[];
}

export interface ImportStudent {
  readonly studentId: string;
  readonly allocationId: string;
  readonly applicationNumber: string;
  readonly attendance: AttendanceStatus;
  readonly resultStatus: string | null;
}

export interface ImportContext {
  readonly maximumMarks: number;
  /** Roll number (upper case) to the student of this exam. */
  readonly students: ReadonlyMap<string, ImportStudent>;
  readonly entryOpen: boolean;
}

export interface ImportValidation {
  readonly valid: readonly ImportRow[];
  readonly errors: readonly ImportError[];
  readonly invalidRows: number;
}

const SCORE_PATTERN = /^-?\d+(\.\d+)?$/;

/** Row-level validation of an import. Never trusts a cell; reports every problem of every row. */
export function validateImportRows(
  rows: readonly RawImportRow[],
  context: ImportContext,
): ImportValidation {
  const errors: ImportError[] = [];
  const valid: ImportRow[] = [];
  const invalid = new Set<number>();
  const rollRows = new Map<string, number[]>();
  const applicationRows = new Map<string, number[]>();
  for (const raw of rows) {
    const roll = raw.roll.trim().toUpperCase();
    const application = raw.application.trim().toUpperCase();
    if (roll !== '') rollRows.set(roll, [...(rollRows.get(roll) ?? []), raw.row]);
    if (application !== '') {
      applicationRows.set(application, [...(applicationRows.get(application) ?? []), raw.row]);
    }
  }
  const others = (all: readonly number[] | undefined, row: number) =>
    (all ?? []).filter((other) => other !== row).join(', ');
  const fail = (row: number, field: string, value: string | null, message: string) => {
    errors.push({ row, field, value: value === '' ? null : value, message });
    invalid.add(row);
  };

  for (const raw of rows) {
    const before = errors.length;
    for (const column of raw.formulaIn) {
      fail(raw.row, column, null, 'Formulas are not allowed. Enter the plain value.');
    }
    const roll = raw.roll.trim().toUpperCase();
    const application = raw.application.trim().toUpperCase();
    if (roll === '') fail(raw.row, IMPORT_COLUMNS.roll, null, 'Roll Number is required.');
    if (application === '') {
      fail(raw.row, IMPORT_COLUMNS.application, null, 'Application Number is required.');
    }

    const student = roll === '' ? undefined : context.students.get(roll);
    if (roll !== '') {
      if ((rollRows.get(roll)?.length ?? 0) > 1) {
        fail(
          raw.row,
          IMPORT_COLUMNS.roll,
          raw.roll,
          `Duplicate roll number (also in row ${others(rollRows.get(roll), raw.row)}).`,
        );
      }
      if (!student) {
        fail(
          raw.row,
          IMPORT_COLUMNS.roll,
          raw.roll,
          'Student is not allocated to this Level 3 exam.',
        );
      }
    }
    if (application !== '') {
      if ((applicationRows.get(application)?.length ?? 0) > 1) {
        fail(
          raw.row,
          IMPORT_COLUMNS.application,
          raw.application,
          `Duplicate application number (also in row ${others(applicationRows.get(application), raw.row)}).`,
        );
      }
      if (student && student.applicationNumber.toUpperCase() !== application) {
        fail(
          raw.row,
          IMPORT_COLUMNS.application,
          raw.application,
          'Application Number does not match the roll number.',
        );
      }
    }
    if (student) {
      if (student.attendance !== 'PRESENT') {
        fail(raw.row, IMPORT_COLUMNS.roll, raw.roll, 'Student was not marked present.');
      }
      if (student.resultStatus !== null && student.resultStatus !== 'DRAFT') {
        fail(
          raw.row,
          IMPORT_COLUMNS.roll,
          raw.roll,
          'The result is already finalized and cannot be overwritten.',
        );
      }
    }
    if (!context.entryOpen) {
      fail(raw.row, IMPORT_COLUMNS.roll, raw.roll, 'The result entry window is closed.');
    }

    const scoreText = raw.score.trim();
    let score = Number.NaN;
    if (scoreText === '') {
      fail(raw.row, IMPORT_COLUMNS.score, null, 'Score is required.');
    } else if (!SCORE_PATTERN.test(scoreText)) {
      fail(raw.row, IMPORT_COLUMNS.score, raw.score, 'Score must be a number.');
    } else {
      score = Number(scoreText);
      const problem = scoreProblem(score, context.maximumMarks);
      if (problem) fail(raw.row, IMPORT_COLUMNS.score, raw.score, problem);
    }
    const remarks = raw.remarks.trim();
    if (remarks.length > 500) {
      fail(raw.row, IMPORT_COLUMNS.remarks, null, 'Remarks can have at most 500 characters.');
    }

    if (errors.length === before && student) {
      valid.push({
        row: raw.row,
        studentId: student.studentId,
        allocationId: student.allocationId,
        score,
        remarks: remarks === '' ? null : remarks,
      });
    }
  }
  return { valid, errors, invalidRows: invalid.size };
}

/** Header cell text compared without case or surrounding spaces. */
export const headerKey = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ');
