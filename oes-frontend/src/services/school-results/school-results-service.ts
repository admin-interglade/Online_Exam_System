import { http } from '@/services/api/api-client';
import { SCHOOL_RESULTS_ENDPOINTS } from '@/services/endpoints';
import {
  type CreateExportRequest,
  type ExportFormat,
  type ReportExport,
  type ReportType,
  type SchoolResultsFilters,
  type SchoolResultsOptions,
  type SchoolResultsPage,
  type SectionPerformance,
  type SortSpec,
} from '@/types/school-results';

import {
  parseExport,
  parseExports,
  parseResultsOptions,
  parseResultsPage,
  parseSectionPerformance,
} from './school-results-parsers';

/** Query parameters of one request. Never contains a school id. */
export type ResultsParams = Readonly<Record<string, string | number>>;

/** Which shared filters each report accepts (the backend rejects any other with 400). */
export const REPORT_FILTERS: Readonly<Record<ReportType, readonly (keyof SchoolResultsFilters)[]>> =
  {
    RESULTS: [
      'examId',
      'examLevelId',
      'grade',
      'from',
      'to',
      'resultStatus',
      'qualificationStatus',
    ],
    QUALIFIED_STUDENTS: ['examId', 'examLevelId', 'grade', 'from', 'to', 'qualificationStatus'],
    SECTION_PERFORMANCE: ['examId', 'grade'],
  };

/**
 * The filters a report sends: only those it accepts and only those that are set, in a fixed order
 * so an unchanged filter keeps the same cache key. A date range is sent only when complete.
 */
export function reportFilters(
  type: ReportType,
  filters: SchoolResultsFilters,
): Record<string, string | number> {
  const params: Record<string, string | number> = {};
  for (const key of REPORT_FILTERS[type]) {
    if (key === 'from' || key === 'to') continue;
    const value = filters[key];
    if (value !== null) params[key] = value;
  }
  if (REPORT_FILTERS[type].includes('from') && filters.from && filters.to) {
    params.from = filters.from;
    params.to = filters.to;
  }
  return params;
}

export function sortParam(sort: readonly SortSpec[]): string {
  return sort.map(({ field, direction }) => `${direction === 'desc' ? '-' : ''}${field}`).join(',');
}

export const SCHOOL_RESULTS_QUERY_KEYS = {
  all: ['school-results'] as const,
  options: () => [...SCHOOL_RESULTS_QUERY_KEYS.all, 'options'] as const,
  results: (params: ResultsParams) =>
    [...SCHOOL_RESULTS_QUERY_KEYS.all, 'results', params] as const,
  qualified: (params: ResultsParams) =>
    [...SCHOOL_RESULTS_QUERY_KEYS.all, 'qualified', params] as const,
  sections: (params: ResultsParams) =>
    [...SCHOOL_RESULTS_QUERY_KEYS.all, 'sections', params] as const,
  exports: () => [...SCHOOL_RESULTS_QUERY_KEYS.all, 'exports'] as const,
};

/** School Results and Reports API. Every call throws ApiError on failure. */
export const schoolResultsService = {
  async fetchOptions(signal?: AbortSignal): Promise<SchoolResultsOptions> {
    return parseResultsOptions(
      await http.get<unknown>(SCHOOL_RESULTS_ENDPOINTS.options, { signal }),
    );
  },
  async fetchResults(params: ResultsParams, signal?: AbortSignal): Promise<SchoolResultsPage> {
    return parseResultsPage(
      await http.get<unknown>(SCHOOL_RESULTS_ENDPOINTS.results, { signal, params }),
    );
  },
  async fetchQualified(params: ResultsParams, signal?: AbortSignal): Promise<SchoolResultsPage> {
    return parseResultsPage(
      await http.get<unknown>(SCHOOL_RESULTS_ENDPOINTS.qualified, { signal, params }),
    );
  },
  async fetchSectionPerformance(
    params: ResultsParams,
    signal?: AbortSignal,
  ): Promise<SectionPerformance> {
    return parseSectionPerformance(
      await http.get<unknown>(SCHOOL_RESULTS_ENDPOINTS.sectionPerformance, { signal, params }),
    );
  },
  async fetchExports(signal?: AbortSignal): Promise<ReportExport[]> {
    return parseExports(await http.get<unknown>(SCHOOL_RESULTS_ENDPOINTS.exports, { signal }));
  },
  async createExport(request: CreateExportRequest): Promise<ReportExport> {
    return parseExport(await http.post<unknown>(SCHOOL_RESULTS_ENDPOINTS.exports, request));
  },
  async downloadExport(id: string): Promise<Blob> {
    return http.get<Blob>(SCHOOL_RESULTS_ENDPOINTS.exportDownload(id), { responseType: 'blob' });
  },
};

/** The request for an export of `type` with the current filters. */
export function exportRequest(
  type: ReportType,
  format: ExportFormat,
  filters: SchoolResultsFilters,
  sort?: readonly SortSpec[],
): CreateExportRequest {
  return {
    reportType: type,
    format,
    filters: reportFilters(type, filters),
    ...(type === 'RESULTS' && sort && sort.length > 0 ? { sort: sortParam(sort) } : {}),
  };
}
