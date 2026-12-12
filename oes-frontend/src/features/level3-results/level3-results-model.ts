import { normalizeApiError } from '@/services/api/api-error';
import {
  type AttendanceMethod,
  type AttendanceStatus,
  type CertificateRule,
  type FinalResult,
  IMPORT_MAX_BYTES,
  type ImportStatus,
  type LeaderboardVisibility,
  type RankingStatus,
  REASON_MAX,
  REASON_MIN,
  type ResultConfig,
  type ResultConfigInput,
  type ResultStatus,
  type TieBreaker,
  type WinnerType,
} from '@/types/level3-results';

/** Pure logic of the Level 3 attendance/results screens (no React, no network). */

export const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';
interface Label {
  readonly label: string;
  readonly tone: Tone;
}

export const ATTENDANCE_TEXT: Readonly<Record<AttendanceStatus, Label>> = {
  PENDING: { label: 'Pending', tone: 'warning' },
  PRESENT: { label: 'Present', tone: 'success' },
  ABSENT: { label: 'Absent', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export const METHOD_TEXT: Readonly<Record<AttendanceMethod, string>> = {
  QR_SCAN: 'QR scan',
  MANUAL: 'Manual',
};

export const RESULT_TEXT: Readonly<Record<ResultStatus, Label>> = {
  PENDING: { label: 'Not entered', tone: 'warning' },
  DRAFT: { label: 'Draft', tone: 'info' },
  FINALIZED: { label: 'Finalized', tone: 'success' },
  PUBLISHED: { label: 'Published', tone: 'success' },
  ABSENT: { label: 'Absent', tone: 'neutral' },
};

export const FINAL_RESULT_TEXT: Readonly<Record<FinalResult, Label>> = {
  QUALIFIED: { label: 'Qualified', tone: 'success' },
  NOT_QUALIFIED: { label: 'Not qualified', tone: 'neutral' },
  ABSENT: { label: 'Absent', tone: 'neutral' },
};

export const WINNER_TEXT: Readonly<Record<WinnerType, string>> = {
  FIRST: 'First place',
  SECOND: 'Second place',
  THIRD: 'Third place',
  RUNNER_UP: 'Runner-up',
};

export const RANKING_STATUS_TEXT: Readonly<Record<RankingStatus, Label>> = {
  NOT_CALCULATED: { label: 'Not calculated', tone: 'warning' },
  CALCULATED: { label: 'Calculated', tone: 'success' },
  STALE: { label: 'Out of date: recalculate', tone: 'danger' },
};

export const IMPORT_STATUS_TEXT: Readonly<Record<ImportStatus, string>> = {
  VALIDATION_COMPLETED: 'Checked',
  VALIDATION_FAILED: 'Nothing can be imported',
  PROCESSING: 'Importing',
  COMPLETED: 'Imported',
  FAILED: 'Failed',
};

export const ATTENDANCE_OPTIONS = (['PENDING', 'PRESENT', 'ABSENT'] as const).map((value) => ({
  value,
  label: ATTENDANCE_TEXT[value].label,
}));

export const RESULT_OPTIONS = (['PENDING', 'DRAFT', 'FINALIZED', 'PUBLISHED'] as const).map(
  (value) => ({ value, label: RESULT_TEXT[value].label }),
);

export const TIE_BREAKER_OPTIONS: readonly { value: TieBreaker; label: string }[] = [
  { value: 'NONE', label: 'None (equal scores share a rank)' },
  { value: 'LEVEL2_SCORE', label: 'Higher Level 2 score' },
  { value: 'LEVEL2_RANK', label: 'Better Level 2 rank' },
];

export const VISIBILITY_OPTIONS: readonly { value: LeaderboardVisibility; label: string }[] = [
  { value: 'NONE', label: 'Hidden' },
  { value: 'STUDENTS', label: 'Signed-in students' },
  { value: 'PUBLIC', label: 'Public' },
];

export const CERTIFICATE_RULE_OPTIONS: readonly { value: CertificateRule; label: string }[] = [
  { value: 'QUALIFIED', label: 'Qualified students' },
  { value: 'WINNERS_ONLY', label: 'Winners only' },
  { value: 'ALL_PARTICIPANTS', label: 'Every student who took the exam' },
];

// ---- Formatting ---------------------------------------------------------------------------

export function formatInstant(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatDay(value: string | null): string {
  if (!value) return '—';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en-GB', { dateStyle: 'medium' });
}

export function formatScore(value: number | null): string {
  return value === null ? '—' : String(Math.round(value * 100) / 100);
}

export function formatPercent(value: number | null): string {
  return value === null ? '—' : `${String(Math.round(value * 100) / 100)}%`;
}

export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

// ---- Validation (the server validates everything again) -----------------------------------

export function validateReason(value: string): string | undefined {
  const reason = value.trim();
  if (reason.length < REASON_MIN)
    return `Enter a reason of at least ${String(REASON_MIN)} characters.`;
  if (reason.length > REASON_MAX) return `Keep the reason to ${String(REASON_MAX)} characters.`;
  return undefined;
}

/** A score: a plain number with at most two decimals, from 0 to the maximum. */
export function validateScore(value: string, maximum: number): string | undefined {
  const entry = value.trim();
  if (entry === '') return 'Enter the score.';
  if (!/^\d+(\.\d{1,2})?$/.test(entry)) return 'Use a number with at most two decimals.';
  if (Number(entry) > maximum) return `The score cannot be more than ${String(maximum)}.`;
  return undefined;
}

export function validateImportFile(file: File): string | undefined {
  if (!file.name.toLowerCase().endsWith('.xlsx')) return 'Choose an Excel file (.xlsx).';
  if (file.size === 0) return 'The file is empty.';
  if (file.size > IMPORT_MAX_BYTES) return 'The file is larger than 5 MB.';
  return undefined;
}

// ---- Result configuration form ------------------------------------------------------------

export interface ConfigValues {
  maximumMarks: string;
  qualifyingPercentage: string;
  resultEntryOpensAt: string;
  resultEntryClosesAt: string;
  tieBreaker: TieBreaker;
  winnerCount: string;
  runnerUpCount: string;
  leaderboardVisibility: LeaderboardVisibility;
  allowPartialImport: boolean;
  certificateTypes: CertificateRule;
}

/** `datetime-local` wants `YYYY-MM-DDTHH:mm` in local time. */
export function toLocalInput(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function configValues(config: ResultConfig): ConfigValues {
  return {
    maximumMarks: String(config.maximumMarks),
    qualifyingPercentage: String(config.qualifyingPercentage),
    resultEntryOpensAt: toLocalInput(config.resultEntryOpensAt),
    resultEntryClosesAt: toLocalInput(config.resultEntryClosesAt),
    tieBreaker: config.tieBreaker,
    winnerCount: String(config.winnerCount),
    runnerUpCount: String(config.runnerUpCount),
    leaderboardVisibility: config.leaderboardVisibility,
    allowPartialImport: config.allowPartialImport,
    certificateTypes: config.certificateTypes,
  };
}

export type ConfigErrors = Partial<Record<keyof ConfigValues, string>>;

export function validateConfig(values: ConfigValues): ConfigErrors {
  const errors: ConfigErrors = {};
  const maximum = Number(values.maximumMarks);
  if (values.maximumMarks.trim() === '' || !Number.isFinite(maximum) || maximum <= 0) {
    errors.maximumMarks = 'Enter the maximum marks (more than 0).';
  }
  const percentage = Number(values.qualifyingPercentage);
  if (
    values.qualifyingPercentage.trim() === '' ||
    !Number.isFinite(percentage) ||
    percentage < 0 ||
    percentage > 100
  ) {
    errors.qualifyingPercentage = 'Enter a percentage from 0 to 100.';
  }
  const wholeNumber = (entry: string) => /^\d{1,3}$/.test(entry.trim());
  if (!wholeNumber(values.winnerCount)) errors.winnerCount = 'Enter a whole number.';
  if (!wholeNumber(values.runnerUpCount)) errors.runnerUpCount = 'Enter a whole number.';
  if (
    values.resultEntryOpensAt &&
    values.resultEntryClosesAt &&
    new Date(values.resultEntryOpensAt) >= new Date(values.resultEntryClosesAt)
  ) {
    errors.resultEntryClosesAt = 'The window must close after it opens.';
  }
  return errors;
}

export function configInput(values: ConfigValues, current: ResultConfig): ResultConfigInput {
  const instant = (entry: string) => (entry ? new Date(entry).toISOString() : null);
  return {
    maximumMarks: Number(values.maximumMarks),
    qualifyingPercentage: Number(values.qualifyingPercentage),
    resultEntryOpensAt: instant(values.resultEntryOpensAt),
    resultEntryClosesAt: instant(values.resultEntryClosesAt),
    tieBreaker: values.tieBreaker,
    winnerCount: Number(values.winnerCount),
    runnerUpCount: Number(values.runnerUpCount),
    leaderboardVisibility: values.leaderboardVisibility,
    allowPartialImport: values.allowPartialImport,
    certificateTypes: values.certificateTypes,
    pendingAttendancePolicy: current.pendingAttendancePolicy,
  };
}

// ---- QR scanner ---------------------------------------------------------------------------

/**
 * The QR code on an admit card holds `…/admit-card/verify/{token}`. The scanner sends only the
 * token; a bare token (pasted by hand) is accepted too. The server validates it either way.
 */
export function extractQrToken(scanned: string): string {
  const value = scanned.trim();
  const marker = '/admit-card/verify/';
  const at = value.indexOf(marker);
  if (at === -1) return value;
  const rest = value.slice(at + marker.length).split(/[?#]/)[0] ?? '';
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}

/** Camera scanning needs both the camera API and the browser's QR detector. */
export function cameraScanSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'mediaDevices' in navigator &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    'BarcodeDetector' in globalThis
  );
}

// ---- Failures -----------------------------------------------------------------------------

export type ResultsAction =
  | 'load'
  | 'scan'
  | 'attendance'
  | 'config'
  | 'result'
  | 'import'
  | 'finalize'
  | 'ranking'
  | 'publish'
  | 'download'
  | 'verify';

export interface ResultsFailure {
  readonly title: string;
  readonly message: string;
  readonly issues: readonly string[];
}

const failure = (
  title: string,
  message: string,
  issues: readonly string[] = [],
): ResultsFailure => ({
  title,
  message,
  issues,
});

/** Wording of every failure. Backend text is never shown, only the codes the contract defines. */
export function describeResultsFailure(error: unknown, action: ResultsAction): ResultsFailure {
  const api = normalizeApiError(error);
  const issues = api.fieldErrors.map((entry) => entry.issue);
  switch (api.code) {
    case 'ATTENDANCE_ALREADY_MARKED':
      return failure(
        'Already checked in',
        'Attendance has already been marked for this student. Nothing was changed.',
      );
    case 'WRONG_SLOT':
      return failure('Wrong slot', 'This admit card is for a different slot.');
    case 'WRONG_EXAM':
      return failure('Wrong exam', 'This admit card is for a different exam.');
    case 'ADMIT_CARD_INVALID':
      return failure(
        'Admit card not valid',
        'This admit card is cancelled, replaced by a newer one, or not genuine.',
      );
    case 'OUTSIDE_SCAN_WINDOW':
      return failure(
        'Check-in is not open',
        'Scanning works on the exam day, from two hours before reporting time until the slot ends.',
      );
    case 'ATTENDANCE_FINALIZED':
      return failure(
        'Attendance is finalized',
        'Only an administrator with the correction permission can change it now.',
      );
    case 'SLOT_NOT_COMPLETED':
      return failure(
        'The slot has not ended',
        'Attendance can be finalized after the exam slot ends.',
      );
    case 'NOT_PRESENT':
      return failure('Student was not present', 'Only students marked present can have a result.');
    case 'RESULT_ENTRY_CLOSED':
      return failure('Result entry is closed', 'The result entry window is not open.');
    case 'RESULT_FINALIZED':
      return failure(
        'Results are finalized',
        'A finalized result cannot be replaced. Use a correction instead.',
      );
    case 'RESULT_PUBLISHED':
      return failure('Results are published', 'A published result cannot be changed.');
    case 'ATTENDANCE_NOT_FINALIZED':
      return failure('Finalize attendance first', 'Attendance must be finalized for every slot.');
    case 'RESULTS_INCOMPLETE':
      return failure(
        'Some results are missing',
        'Every student who was present needs a result before results can be finalized.',
        issues,
      );
    case 'IMPORT_HAS_ERRORS':
      return failure(
        'The file has errors',
        'Fix the rows listed, or import only the valid rows if your settings allow it.',
      );
    case 'RESULTS_NOT_FINALIZED':
      return failure('Finalize results first', 'Rankings are calculated from finalized results.');
    case 'LEADERBOARD_HIDDEN':
      return failure('Leaderboard not available', 'The leaderboard is not shown for this exam.');
    default:
      break;
  }
  switch (api.kind) {
    case 'unauthorized':
      return failure('Your session has ended', 'Sign in again, then repeat this action.');
    case 'forbidden':
      return failure('Not allowed', 'You do not have permission to do this.');
    case 'notFound':
      return failure(
        'Not found',
        action === 'download' || action === 'verify'
          ? 'There is nothing to show for this yet.'
          : 'This item no longer exists. The latest data was loaded.',
      );
    case 'conflict':
      return failure(
        'That is no longer possible',
        'The current state does not allow this. The latest data was loaded: review it and try again.',
        issues,
      );
    case 'validation':
      return failure(
        'Check the entries',
        'The server did not accept the values. Review them and try again.',
        issues,
      );
    case 'network':
    case 'timeout':
      return failure(
        'No connection',
        'We could not reach the server. Check your connection and try again.',
      );
    default:
      return failure(
        action === 'load' ? "We couldn't load this" : 'That did not work',
        'Something went wrong on our side. Please try again later.',
      );
  }
}
