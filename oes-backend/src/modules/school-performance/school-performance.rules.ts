import { MIN_PARTICIPATION_REGISTRATIONS } from '../organization-dashboard/index.js';
import { MIN_RANKING_RESULTS, rate } from '../school-admin-dashboard/index.js';

/**
 * Calculation rules of School Performance Comparison (ADR 0019). Pure functions, unit-tested in
 * tests/unit/school-performance-rules.test.ts and documented in docs/school-performance-api.md.
 * The thresholds and the performance figure are shared with the Organization Admin and School
 * Admin dashboards so every screen shows the same numbers. Items marked "to confirm" are
 * provisional and need business sign-off.
 */

export const METRICS = ['AVERAGE_SCORE', 'PASS_RATE', 'QUALIFIERS', 'PARTICIPATION'] as const;
export type Metric = (typeof METRICS)[number];

/** Results (student × exam) a school needs before it is ranked by a result-based metric. */
export const MIN_RESULTS = MIN_RANKING_RESULTS;
/** CONFIRMED registrations a school needs before it is ranked by participation. */
export const MIN_REGISTRATIONS = MIN_PARTICIPATION_REGISTRATIONS;

/** Schools one comparison may hold. */
export const MIN_COMPARE = 2;
export const MAX_COMPARE = 10;

export const METRIC_LABELS: Readonly<Record<Metric, string>> = {
  AVERAGE_SCORE: 'Average student score (%)',
  PASS_RATE: 'Pass percentage (%)',
  QUALIFIERS: 'Qualifiers for the next level',
  PARTICIPATION: 'Exam participation rate (%)',
};

/** Plain-language definitions, returned by the API and written into every export. */
export const METRIC_DEFINITIONS: Readonly<Record<Metric, string>> = {
  AVERAGE_SCORE:
    "Mean of each student's best PUBLISHED percentage per exam (exams started in the period). Provisional and withheld results never count.",
  PASS_RATE:
    'Students whose best PUBLISHED result for an exam is PASS ÷ students with a PUBLISHED result for that exam (student × exam pairs).',
  QUALIFIERS:
    'Unique students with a PUBLISHED PASS at an exam level that has a higher active level, counted once per level they qualify from (Level 1 → 2, Level 2 → 3).',
  PARTICIPATION:
    'Students who started at least one attempt ÷ CONFIRMED (paid) registrations, for exams started in the period. Absent = registered − appeared.',
};

export interface SchoolFigures {
  readonly schoolId: string;
  readonly name: string;
  /** CONFIRMED registrations for exams in scope. */
  readonly registered: number;
  /** Of those, registrations with at least one attempt. */
  readonly appeared: number;
  /** Student × exam pairs with a PUBLISHED result. */
  readonly results: number;
  /** Of those, pairs whose best published result is PASS. */
  readonly passed: number;
  /** Mean best published percentage, two decimals; `null` without results. */
  readonly averageScore: number | null;
  /** Unique students qualifying, summed over levels. */
  readonly qualifiers: number;
}

export type RankingStatus = 'RANKED' | 'INSUFFICIENT_DATA' | 'NO_DATA';

export interface MetricValue {
  /** The figure; `null` when there is nothing to compute it from (never 0 for "no data"). */
  readonly value: number | null;
  /** What the figure is based on (results, or registrations for participation). */
  readonly sampleSize: number;
  readonly minimumSample: number;
}

/** The metric's value and sample for one school. */
export function metricValue(metric: Metric, school: SchoolFigures): MetricValue {
  switch (metric) {
    case 'AVERAGE_SCORE':
      return { value: school.averageScore, sampleSize: school.results, minimumSample: MIN_RESULTS };
    case 'PASS_RATE':
      return {
        value: rate(school.passed, school.results),
        sampleSize: school.results,
        minimumSample: MIN_RESULTS,
      };
    case 'QUALIFIERS':
      return {
        value: school.results > 0 ? school.qualifiers : null,
        sampleSize: school.results,
        minimumSample: MIN_RESULTS,
      };
    case 'PARTICIPATION':
      return {
        value: rate(school.appeared, school.registered),
        sampleSize: school.registered,
        minimumSample: MIN_REGISTRATIONS,
      };
  }
}

export interface RankedSchool extends MetricValue {
  readonly schoolId: string;
  readonly name: string;
  readonly rank: number | null;
  readonly status: RankingStatus;
}

/**
 * Competition ranking ("1, 2, 2, 4") by one metric, higher is better. Only schools whose sample
 * reaches the minimum are ranked; equal (displayed) values share a rank. Unranked schools follow,
 * with `INSUFFICIENT_DATA` (some data, below the minimum) or `NO_DATA`. Within a rank, schools
 * are listed by larger sample, then name — display order only, never a tie-breaker. To confirm.
 */
export function rankSchools(metric: Metric, schools: readonly SchoolFigures[]): RankedSchool[] {
  const entries = schools.map((school) => {
    const value = metricValue(metric, school);
    const eligible = value.value !== null && value.sampleSize >= value.minimumSample;
    return { school, value, eligible };
  });
  const byOrder = (a: (typeof entries)[number], b: (typeof entries)[number]): number =>
    (b.value.value ?? -1) - (a.value.value ?? -1) ||
    b.value.sampleSize - a.value.sampleSize ||
    a.school.name.localeCompare(b.school.name) ||
    a.school.schoolId.localeCompare(b.school.schoolId);

  const ranked = entries.filter((entry) => entry.eligible).sort(byOrder);
  const result: RankedSchool[] = [];
  let previous: number | null = null;
  let rank = 0;
  ranked.forEach((entry, index) => {
    if (entry.value.value !== previous) {
      rank = index + 1;
      previous = entry.value.value;
    }
    result.push({
      schoolId: entry.school.schoolId,
      name: entry.school.name,
      ...entry.value,
      rank,
      status: 'RANKED',
    });
  });
  for (const entry of entries.filter((item) => !item.eligible).sort(byOrder)) {
    result.push({
      schoolId: entry.school.schoolId,
      name: entry.school.name,
      ...entry.value,
      rank: null,
      status: entry.value.sampleSize === 0 ? 'NO_DATA' : 'INSUFFICIENT_DATA',
    });
  }
  return result;
}

export interface LevelRef {
  readonly id: string;
  readonly name: string;
  readonly sequence: number;
  readonly isActive: boolean;
}

/**
 * The level a PASS at `level` qualifies for: the active level with the smallest higher sequence.
 * `null` at the top level (a pass there qualifies for nothing further). Same rule as School
 * Results (`nextEligibleLevel`). To confirm.
 */
export function nextLevel(level: LevelRef, levels: readonly LevelRef[]): LevelRef | null {
  return (
    levels
      .filter((item) => item.isActive && item.sequence > level.sequence)
      .sort((a, b) => a.sequence - b.sequence)[0] ?? null
  );
}

/** Two decimals; `null` stays `null`. */
export function round2(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

// --- exports ------------------------------------------------------------------------------------

export const EXPORT_TYPES = ['RANKING', 'COMPARISON', 'HEATMAP'] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

export const EXPORT_FORMATS = ['XLSX', 'CSV'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_STATUSES = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED'] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

/** How long a finished file can be downloaded. To confirm. */
export const EXPORT_RETENTION_HOURS = 24;
export const EXPORT_MAX_ATTEMPTS = 3;
export const EXPORT_LOCK_TIMEOUT_MINUTES = 10;
export const EXPORT_LIST_LIMIT = 20;

export const EXPORT_TITLES: Readonly<Record<ExportType, string>> = {
  RANKING: 'School ranking',
  COMPARISON: 'School comparison',
  HEATMAP: 'Section-wise performance',
};

const SLUGS: Readonly<Record<ExportType, string>> = {
  RANKING: 'school-ranking',
  COMPARISON: 'school-comparison',
  HEATMAP: 'section-performance',
};

export const CONTENT_TYPES: Readonly<Record<ExportFormat, string>> = {
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  CSV: 'text/csv; charset=utf-8',
};

/** e.g. `school-ranking-2026-12-04.xlsx`. No user-controlled text. */
export function exportFileName(type: ExportType, format: ExportFormat, day: string): string {
  return `${SLUGS[type]}-${day}.${format.toLowerCase()}`;
}

export function effectiveExportStatus(
  status: ExportStatus,
  expiresAt: Date | null,
  now: Date,
): ExportStatus {
  if (status === 'COMPLETED' && expiresAt !== null && expiresAt <= now) return 'EXPIRED';
  return status;
}

/** A cell a spreadsheet would run as a formula is written as text (formula injection). */
export function guardCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** RFC 4180 CSV with a byte-order mark; every text cell is formula-guarded. */
export function toCsv(rows: readonly (readonly (string | number | null)[])[]): Buffer {
  const cell = (value: string | number | null): string => {
    if (value === null) return '';
    if (typeof value === 'number') return String(value);
    const text = guardCell(value);
    return /[",\r\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const text = rows.map((row) => row.map(cell).join(',')).join('\r\n');
  return Buffer.from(`\uFEFF${text}\r\n`, 'utf8');
}

// --- sharing ------------------------------------------------------------------------------------

export const SHARE_DELIVERY_STATUSES = ['SENT', 'FAILED'] as const;
export type ShareDeliveryStatus = (typeof SHARE_DELIVERY_STATUSES)[number];
