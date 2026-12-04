import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { qualificationFromOutcome, type QualificationStatus } from '../student-dashboard/index.js';

/**
 * Rules of School Results and Reports (ADR 0014). Pure functions and constants, unit-tested in
 * tests/unit/school-results-rules.test.ts and documented in docs/school-results-api.md. Values
 * marked "to confirm" are provisional defaults awaiting business sign-off.
 */

/** The authenticated School Admin's school. Never read from the request. */
export interface SchoolScope {
  readonly organizationId: string;
  readonly schoolId: string;
}

/** The school comes from the session only. A principal without one gets 403. */
export function requireSchoolScope(principal: Principal): SchoolScope {
  const tenant = principal.tenant;
  if (!tenant?.schoolId) throw AppError.forbidden(undefined, 'no-school-scope');
  return { organizationId: tenant.organizationId, schoolId: tenant.schoolId };
}

/** Result status shown per student and exam. PENDING: no PUBLISHED result yet. */
export const RESULT_STATUSES = ['PASS', 'FAIL', 'DISQUALIFIED', 'PENDING'] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];

export const QUALIFICATION_STATUSES = ['QUALIFIED', 'NOT_QUALIFIED', 'PENDING'] as const;
export type { QualificationStatus };

export type Outcome = 'PASS' | 'FAIL' | 'DISQUALIFIED';

/**
 * Status of a student's result of record for an exam. Only a PUBLISHED result counts; a
 * provisional or withheld one is PENDING and its marks are not shown. To confirm.
 */
export function resultStatus(status: string, outcome: Outcome): ResultStatus {
  return status === 'PUBLISHED' ? outcome : 'PENDING';
}

/** The existing student-dashboard rule: a published PASS qualifies, FAIL/DISQUALIFIED do not. */
export function qualificationStatus(status: string, outcome: Outcome): QualificationStatus {
  return qualificationFromOutcome(status === 'PUBLISHED' ? outcome : null);
}

export interface LevelRef {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly sequence: number;
}

/**
 * The level a qualified student may sit next: the active level with the smallest sequence above
 * the completed one. `null` when not qualified or at the top level. To confirm.
 */
export function nextEligibleLevel(
  qualification: QualificationStatus,
  completedSequence: number,
  levels: readonly (LevelRef & { readonly isActive: boolean })[],
): LevelRef | null {
  if (qualification !== 'QUALIFIED') return null;
  const next = levels
    .filter((level) => level.isActive && level.sequence > completedSequence)
    .sort((a, b) => a.sequence - b.sequence)[0];
  return next ? { id: next.id, code: next.code, name: next.name, sequence: next.sequence } : null;
}

/** One decimal, for averages and differences. `null` stays `null`. */
export function round1(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.round(value * 10) / 10;
}

/**
 * Minimum PUBLISHED results from OTHER schools (and unaffiliated students) before the overall
 * average is shown. With fewer, the overall average and the school's own figures together would
 * reveal a few other students' scores. To confirm.
 */
export const MIN_COMPARISON_OTHERS = 5;

export type ComparisonStatus = 'AVAILABLE' | 'TOO_FEW_RESULTS';

export interface Comparison {
  readonly schoolAverage: number | null;
  readonly overallAverage: number | null;
  /** School − overall, from the two rounded averages (so it matches what is shown). */
  readonly difference: number | null;
  readonly schoolStudents: number;
  readonly overallStudents: number;
  readonly comparison: ComparisonStatus;
}

/** Builds one comparison line from raw averages and counts. */
export function compare(input: {
  readonly schoolAverage: number | null;
  readonly overallAverage: number | null;
  readonly schoolStudents: number;
  readonly overallStudents: number;
}): Comparison {
  const others = input.overallStudents - input.schoolStudents;
  const available = others >= MIN_COMPARISON_OTHERS;
  const schoolAverage = input.schoolStudents > 0 ? round1(input.schoolAverage) : null;
  const overallAverage = available ? round1(input.overallAverage) : null;
  return {
    schoolAverage,
    overallAverage,
    difference:
      schoolAverage === null || overallAverage === null
        ? null
        : round1(schoolAverage - overallAverage),
    schoolStudents: input.schoolStudents,
    overallStudents: available ? input.overallStudents : 0,
    comparison: available ? 'AVAILABLE' : 'TOO_FEW_RESULTS',
  };
}

// --- exports ------------------------------------------------------------------------------------

export const REPORT_TYPES = ['RESULTS', 'SECTION_PERFORMANCE', 'QUALIFIED_STUDENTS'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const EXPORT_FORMATS = ['XLSX', 'PDF'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_STATUSES = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED'] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

/** Rows one export may hold. More fails with TOO_MANY_ROWS: narrow the filters. To confirm. */
export const EXPORT_MAX_ROWS: Readonly<Record<ExportFormat, number>> = { XLSX: 10_000, PDF: 2_000 };

/** How long a finished file can be downloaded before it is deleted. To confirm. */
export const EXPORT_RETENTION_HOURS = 24;

/** A PROCESSING job untouched this long is assumed lost (crashed worker) and retried. */
export const EXPORT_LOCK_TIMEOUT_MINUTES = 10;

/** Tries per export before it is marked FAILED. */
export const EXPORT_MAX_ATTEMPTS = 3;

/** Recent exports listed per school. */
export const EXPORT_LIST_LIMIT = 20;

export const REPORT_TITLES: Readonly<Record<ReportType, string>> = {
  RESULTS: 'Examination results',
  SECTION_PERFORMANCE: 'Section-wise performance',
  QUALIFIED_STUDENTS: 'Qualified students',
};

const SLUGS: Readonly<Record<ReportType, string>> = {
  RESULTS: 'examination-results',
  SECTION_PERFORMANCE: 'section-performance',
  QUALIFIED_STUDENTS: 'qualified-students',
};

export const CONTENT_TYPES: Readonly<Record<ExportFormat, string>> = {
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  PDF: 'application/pdf',
};

/** Download name, e.g. `examination-results-2026-12-04.xlsx`. No user-controlled text. */
export function exportFileName(type: ReportType, format: ExportFormat, day: string): string {
  return `${SLUGS[type]}-${day}.${format.toLowerCase()}`;
}

/** What the client may do with an export. A COMPLETED one past its expiry counts as EXPIRED. */
export function effectiveExportStatus(
  status: ExportStatus,
  expiresAt: Date | null,
  now: Date,
): ExportStatus {
  if (status === 'COMPLETED' && expiresAt !== null && expiresAt <= now) return 'EXPIRED';
  return status;
}
