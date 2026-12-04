import {
  type CreateExportRequest,
  type ExportFormat,
  type ExportStatus,
  type ExportType,
  type Metric,
  METRICS,
  type PerformanceFilters,
  type RankStatus,
} from '@/types/school-performance';
import { type Tone } from '@/types/ui';

/*
 * School Performance Comparison page state. Everything a user chooses (view, filters, metric,
 * page, compared schools) lives in the URL, so a view can be bookmarked, shared with a colleague
 * and survives the back button and the trip to a school's detail page.
 */

export const VIEWS = ['rankings', 'heatmap', 'compare', 'exports'] as const;
export type PerformanceView = (typeof VIEWS)[number];

export interface PerformanceState {
  view: PerformanceView;
  filters: PerformanceFilters;
  metric: Metric;
  page: number;
  pageSize: number;
  /** Schools chosen for the comparison and the heatmap. */
  schoolIds: string[];
}

export const NO_FILTERS: PerformanceFilters = {
  from: null,
  to: null,
  categoryId: null,
  examLevelId: null,
  examId: null,
};

export const PAGE_SIZES = [10, 20, 50] as const;
const DEFAULT_PAGE_SIZE = 20;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILTER_KEYS = ['categoryId', 'examLevelId', 'examId'] as const;

const id = (value: string | null) => (value && UUID.test(value) ? value : null);
const positive = (value: string | null, fallback: number) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
};

/** Reads the shared filters; anything malformed is dropped rather than sent. */
export function readFilters(params: URLSearchParams): PerformanceFilters {
  const from = params.get('from');
  const to = params.get('to');
  const period = from && to && DAY.test(from) && DAY.test(to) && from <= to;
  return {
    from: period ? from : null,
    to: period ? to : null,
    categoryId: id(params.get('categoryId')),
    examLevelId: id(params.get('examLevelId')),
    examId: id(params.get('examId')),
  };
}

export function readState(params: URLSearchParams): PerformanceState {
  const view = params.get('view');
  const metric = params.get('metric');
  const pageSize = positive(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  return {
    view: VIEWS.includes(view as PerformanceView) ? (view as PerformanceView) : 'rankings',
    filters: readFilters(params),
    metric: METRICS.includes(metric as Metric) ? (metric as Metric) : 'AVERAGE_SCORE',
    page: positive(params.get('page'), 1),
    pageSize: (PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_PAGE_SIZE,
    schoolIds: [
      ...new Set(
        (params.get('schools') ?? '')
          .split(',')
          .map((item) => id(item.trim()))
          .filter((item): item is string => item !== null),
      ),
    ],
  };
}

/** Only the filters that are set, so URLs stay short. */
export function writeFilters(filters: PerformanceFilters, params = new URLSearchParams()) {
  if (filters.from && filters.to) {
    params.set('from', filters.from);
    params.set('to', filters.to);
  }
  for (const key of FILTER_KEYS) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
  return params;
}

/** Defaults are left out of the URL. */
export function writeState(state: PerformanceState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.view !== 'rankings') params.set('view', state.view);
  writeFilters(state.filters, params);
  if (state.metric !== 'AVERAGE_SCORE') params.set('metric', state.metric);
  if (state.page > 1) params.set('page', String(state.page));
  if (state.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(state.pageSize));
  if (state.schoolIds.length > 0) params.set('schools', state.schoolIds.join(','));
  return params;
}

export function countActiveFilters(filters: PerformanceFilters): number {
  return (
    (filters.from && filters.to ? 1 : 0) + FILTER_KEYS.filter((key) => filters[key] !== null).length
  );
}

/** A problem with a drafted period, or null. */
export function validatePeriod(filters: PerformanceFilters, maxRangeDays: number): string | null {
  if (!filters.from && !filters.to) return null;
  if (!filters.from || !filters.to) return 'Choose both dates, or neither.';
  if (filters.from > filters.to) return 'The end date is before the start date.';
  const days = (Date.parse(filters.to) - Date.parse(filters.from)) / 86_400_000 + 1;
  if (days > maxRangeDays) return `Choose at most ${String(maxRangeDays)} days.`;
  return null;
}

// --- labels and formatting -------------------------------------------------------------------

export const METRIC_SHORT_LABELS: Record<Metric, string> = {
  AVERAGE_SCORE: 'Average score',
  PASS_RATE: 'Pass %',
  QUALIFIERS: 'Qualifiers',
  PARTICIPATION: 'Participation',
};

export const RANK_STATUS_LABELS: Record<RankStatus, string> = {
  RANKED: 'Ranked',
  INSUFFICIENT_DATA: 'Too few results',
  NO_DATA: 'No data',
  NOT_RANKED: 'Inactive school',
};

export const EXPORT_LABELS: Record<ExportType, string> = {
  RANKING: 'School ranking',
  COMPARISON: 'School comparison',
  HEATMAP: 'Section heatmap',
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

/** "No data" is an em dash, never 0. */
export const NO_DATA = '—';

const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

export function formatPercent(value: number | null): string {
  return value === null ? NO_DATA : `${number.format(value)}%`;
}

export function formatCount(value: number): string {
  return value.toLocaleString('en-IN');
}

/** A metric's value: qualifiers are a count, the rest percentages. */
export function formatMetric(metric: Metric, value: number | null): string {
  if (value === null) return NO_DATA;
  return metric === 'QUALIFIERS' ? formatCount(value) : formatPercent(value);
}

export function formatInstant(iso: string | null, timeZone?: string): string {
  if (!iso) return NO_DATA;
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(iso));
}

const dayFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function formatDay(day: string): string {
  return dayFormat.format(new Date(`${day}T00:00:00Z`));
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return NO_DATA;
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${number.format(bytes / 1024)} KB`;
  return `${number.format(bytes / (1024 * 1024))} MB`;
}

/**
 * Heat level of a section average for the colour scale: 0–4 in 20-point bands; `null` (no data)
 * has its own pattern. Colour is never the only cue: every cell also shows its number.
 */
export function heatLevel(value: number | null): 'none' | 0 | 1 | 2 | 3 | 4 {
  if (value === null) return 'none';
  return Math.min(4, Math.floor(value / 20)) as 0 | 1 | 2 | 3 | 4;
}

/** The problem with a comparison selection, or null when it can be compared. */
export function selectionProblem(count: number, limits: { min: number; max: number }) {
  if (count < limits.min) return `Choose at least ${String(limits.min)} schools to compare.`;
  if (count > limits.max) return `Choose at most ${String(limits.max)} schools.`;
  return null;
}

// --- exports ---------------------------------------------------------------------------------

/**
 * The export request for the current view, or why it cannot be made. Each report sends only the
 * filters it accepts (the backend rejects any other with 400).
 */
export function exportRequest(
  type: ExportType,
  format: ExportFormat,
  state: PerformanceState,
  compare: { min: number; max: number },
): { request: CreateExportRequest } | { problem: string } {
  const filters = Object.fromEntries(writeFilters(state.filters).entries());
  switch (type) {
    case 'RANKING':
      return {
        request: { reportType: type, format, filters: { ...filters, metric: state.metric } },
      };
    case 'COMPARISON':
      if (state.schoolIds.length < compare.min || state.schoolIds.length > compare.max) {
        return {
          problem: `Choose ${String(compare.min)} to ${String(compare.max)} schools in Compare schools first.`,
        };
      }
      return {
        request: { reportType: type, format, filters: { ...filters, schoolIds: state.schoolIds } },
      };
    case 'HEATMAP':
      if (!state.filters.examId) return { problem: 'Choose an exam first.' };
      return {
        request: {
          reportType: type,
          format,
          filters: {
            examId: state.filters.examId,
            ...(state.filters.categoryId ? { categoryId: state.filters.categoryId } : {}),
          },
        },
      };
  }
}
