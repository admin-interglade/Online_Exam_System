import {
  type ExportStatus,
  type QualificationStatus,
  type ReportType,
  type ResultScore,
  type ResultStatus,
} from '@/types/school-results';
import { type Tone } from '@/types/ui';

export const RESULT_LABELS: Record<ResultStatus, string> = {
  PASS: 'Pass',
  FAIL: 'Fail',
  DISQUALIFIED: 'Disqualified',
  PENDING: 'Pending',
};

export const RESULT_TONES: Record<ResultStatus, Tone> = {
  PASS: 'success',
  FAIL: 'error',
  DISQUALIFIED: 'warning',
  PENDING: 'neutral',
};

export const QUALIFICATION_LABELS: Record<QualificationStatus, string> = {
  QUALIFIED: 'Qualified',
  NOT_QUALIFIED: 'Not qualified',
  PENDING: 'Pending',
};

export const QUALIFICATION_TONES: Record<QualificationStatus, Tone> = {
  QUALIFIED: 'success',
  NOT_QUALIFIED: 'neutral',
  PENDING: 'info',
};

export const REPORT_LABELS: Record<ReportType, string> = {
  RESULTS: 'Examination results',
  SECTION_PERFORMANCE: 'Section-wise performance',
  QUALIFIED_STUDENTS: 'Qualified students',
};

export const EXPORT_STATUS_LABELS: Record<ExportStatus, string> = {
  PENDING: 'Queued',
  PROCESSING: 'Generating',
  COMPLETED: 'Ready',
  FAILED: 'Failed',
  EXPIRED: 'Expired',
};

export const EXPORT_STATUS_TONES: Record<ExportStatus, Tone> = {
  PENDING: 'neutral',
  PROCESSING: 'info',
  COMPLETED: 'success',
  FAILED: 'error',
  EXPIRED: 'neutral',
};

/** "No data" is shown as an em dash, never as 0. */
export const NO_DATA = '—';

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** ISO day ("2026-10-25") → "25 Oct 2026". */
export function formatDay(day: string | null): string {
  return day ? dateFormat.format(new Date(`${day}T00:00:00Z`)) : NO_DATA;
}

export function formatInstant(iso: string | null, timeZone?: string): string {
  if (!iso) return NO_DATA;
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(iso));
}

const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

export function formatScore(score: ResultScore | null): string {
  return score
    ? `${number.format(score.marksObtained)} / ${number.format(score.totalMarks)}`
    : NO_DATA;
}

export function formatPercent(value: number | null): string {
  return value === null ? NO_DATA : `${number.format(value)}%`;
}

/** Percentage points with a sign: "+6", "−2.5", "0". */
export function formatDifference(value: number | null): string {
  if (value === null) return NO_DATA;
  if (value === 0) return '0';
  return `${value > 0 ? '+' : '−'}${number.format(Math.abs(value))}`;
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return NO_DATA;
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${number.format(bytes / 1024)} KB`;
  return `${number.format(bytes / (1024 * 1024))} MB`;
}
