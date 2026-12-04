import { http } from '@/services/api/api-client';
import { SCHOOL_PERFORMANCE_ENDPOINTS } from '@/services/endpoints';
import {
  type Comparison,
  type CreateExportRequest,
  type CreateShareRequest,
  type PerformanceExport,
  type PerformanceFilters,
  type PerformanceOptions,
  type Rankings,
  type SchoolDetail,
  type SectionPerformance,
  type Share,
  type SharedReport,
  type SharedReportPage,
  type ShareRecipients,
  type ShareSummary,
} from '@/types/school-performance';

import {
  parseComparison,
  parseExport,
  parseExports,
  parseOptions,
  parseRankings,
  parseRecipients,
  parseSchoolDetail,
  parseSectionPerformance,
  parseShare,
  parseSharedReport,
  parseSharedReports,
  parseShareResult,
  parseShares,
} from './school-performance-parsers';

/** Query parameters of one request. Never contains an organization id. */
export type PerformanceParams = Readonly<Record<string, string | number>>;

/**
 * The shared filters as request parameters: only those set, in a fixed order so an unchanged
 * filter keeps the same cache key. A period is sent only when complete.
 */
export function filterParams(filters: PerformanceFilters): Record<string, string> {
  const params: Record<string, string> = {};
  if (filters.from && filters.to) {
    params.from = filters.from;
    params.to = filters.to;
  }
  if (filters.categoryId) params.categoryId = filters.categoryId;
  if (filters.examLevelId) params.examLevelId = filters.examLevelId;
  if (filters.examId) params.examId = filters.examId;
  return params;
}

export const SCHOOL_PERFORMANCE_QUERY_KEYS = {
  all: ['school-performance'] as const,
  options: () => [...SCHOOL_PERFORMANCE_QUERY_KEYS.all, 'options'] as const,
  rankings: (params: PerformanceParams) =>
    [...SCHOOL_PERFORMANCE_QUERY_KEYS.all, 'rankings', params] as const,
  sections: (params: PerformanceParams) =>
    [...SCHOOL_PERFORMANCE_QUERY_KEYS.all, 'sections', params] as const,
  comparison: (params: PerformanceParams) =>
    [...SCHOOL_PERFORMANCE_QUERY_KEYS.all, 'comparison', params] as const,
  school: (schoolId: string, params: PerformanceParams) =>
    [...SCHOOL_PERFORMANCE_QUERY_KEYS.all, 'school', schoolId, params] as const,
  recipients: (schoolId: string) =>
    [...SCHOOL_PERFORMANCE_QUERY_KEYS.all, 'recipients', schoolId] as const,
  exports: () => [...SCHOOL_PERFORMANCE_QUERY_KEYS.all, 'exports'] as const,
  shares: (params: PerformanceParams) =>
    [...SCHOOL_PERFORMANCE_QUERY_KEYS.all, 'shares', params] as const,
  sharedReports: (params: PerformanceParams) =>
    ['shared-performance-reports', 'list', params] as const,
  sharedReport: (id: string) => ['shared-performance-reports', 'one', id] as const,
};

/** School Performance Comparison API. Every call throws ApiError on failure. */
export const schoolPerformanceService = {
  async fetchOptions(signal?: AbortSignal): Promise<PerformanceOptions> {
    return parseOptions(await http.get<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.options, { signal }));
  },
  async fetchRankings(params: PerformanceParams, signal?: AbortSignal): Promise<Rankings> {
    return parseRankings(
      await http.get<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.rankings, { signal, params }),
    );
  },
  async fetchSectionPerformance(
    params: PerformanceParams,
    signal?: AbortSignal,
  ): Promise<SectionPerformance> {
    return parseSectionPerformance(
      await http.get<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.sectionPerformance, { signal, params }),
    );
  },
  async fetchComparison(params: PerformanceParams, signal?: AbortSignal): Promise<Comparison> {
    return parseComparison(
      await http.get<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.comparison, { signal, params }),
    );
  },
  async fetchSchool(
    schoolId: string,
    params: PerformanceParams,
    signal?: AbortSignal,
  ): Promise<SchoolDetail> {
    return parseSchoolDetail(
      await http.get<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.school(schoolId), { signal, params }),
    );
  },
  async fetchRecipients(schoolId: string, signal?: AbortSignal): Promise<ShareRecipients> {
    return parseRecipients(
      await http.get<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.shareRecipients(schoolId), { signal }),
    );
  },
  async fetchExports(signal?: AbortSignal): Promise<PerformanceExport[]> {
    return parseExports(await http.get<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.exports, { signal }));
  },
  async createExport(request: CreateExportRequest): Promise<PerformanceExport> {
    return parseExport(await http.post<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.exports, request));
  },
  async downloadExport(id: string): Promise<Blob> {
    return http.get<Blob>(SCHOOL_PERFORMANCE_ENDPOINTS.exportDownload(id), {
      responseType: 'blob',
    });
  },
  async fetchShares(
    params: PerformanceParams,
    signal?: AbortSignal,
  ): Promise<{ items: ShareSummary[] }> {
    return parseShares(
      await http.get<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.shares, { signal, params }),
    );
  },
  async fetchShare(id: string, signal?: AbortSignal): Promise<Share> {
    return parseShare(
      await http.get<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.shareById(id), { signal }),
    );
  },
  async createShare(request: CreateShareRequest): Promise<{ share: Share; replayed: boolean }> {
    return parseShareResult(await http.post<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.shares, request));
  },
  async fetchSharedReports(
    params: PerformanceParams,
    signal?: AbortSignal,
  ): Promise<SharedReportPage> {
    return parseSharedReports(
      await http.get<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.sharedReports, { signal, params }),
    );
  },
  async fetchSharedReport(id: string, signal?: AbortSignal): Promise<SharedReport> {
    return parseSharedReport(
      await http.get<unknown>(SCHOOL_PERFORMANCE_ENDPOINTS.sharedReportById(id), { signal }),
    );
  },
};
