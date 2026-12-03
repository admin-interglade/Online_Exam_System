import { http } from '@/services/api/api-client';
import { AUTH_ENDPOINTS, SCHOOL_ENDPOINTS } from '@/services/endpoints';
import {
  type AcceptInvitationRequest,
  type CreateSchoolAdminRequest,
  type CreateSchoolAdminResult,
  type CreateSchoolRequest,
  type DeactivateSchoolResult,
  type School,
  type SchoolAdmin,
  type SchoolCodeAvailability,
  type SchoolListFilters,
  type SchoolListQuery,
  type SchoolOptions,
  type SchoolPage,
  type UpdateSchoolRequest,
  type UploadedLogo,
} from '@/types/schools';

import {
  parseActivateResult,
  parseCodeAvailability,
  parseCodeSuggestion,
  parseCreateSchoolAdminResult,
  parseDeactivateResult,
  parseSchool,
  parseSchoolAdmin,
  parseSchoolAdmins,
  parseSchoolOptions,
  parseSchoolPage,
  parseUploadedLogo,
} from './school-parsers';

export const SCHOOL_QUERY_KEYS = {
  all: ['schools'] as const,
  options: () => [...SCHOOL_QUERY_KEYS.all, 'options'] as const,
  lists: () => [...SCHOOL_QUERY_KEYS.all, 'list'] as const,
  list: (query: SchoolListQuery) => [...SCHOOL_QUERY_KEYS.lists(), query] as const,
  detail: (id: string) => [...SCHOOL_QUERY_KEYS.all, 'detail', id] as const,
  logo: (id: string, logoId: string) => [...SCHOOL_QUERY_KEYS.all, 'logo', id, logoId] as const,
  admins: (id: string) => [...SCHOOL_QUERY_KEYS.all, 'admins', id] as const,
};

/** Query parameters for the list and the export; empty filters are left out. */
export function filterParams(filters: SchoolListFilters): Record<string, string> {
  const params: Record<string, string> = {};
  if (filters.q.trim() !== '') params.q = filters.q.trim();
  if (filters.status) params.status = filters.status;
  if (filters.board) params.board = filters.board;
  if (filters.state) params.state = filters.state;
  if (filters.city.trim() !== '') params.city = filters.city.trim();
  return params;
}

function listParams(query: SchoolListQuery): Record<string, string> {
  const sort = `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`;
  return {
    ...filterParams(query),
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort,
  };
}

/** School management for Portal Admins. Every call throws ApiError on failure. */
export const schoolService = {
  async fetchOptions(signal?: AbortSignal): Promise<SchoolOptions> {
    return parseSchoolOptions(await http.get<unknown>(SCHOOL_ENDPOINTS.options, { signal }));
  },

  async fetchSchools(query: SchoolListQuery, signal?: AbortSignal): Promise<SchoolPage> {
    const payload = await http.get<unknown>(SCHOOL_ENDPOINTS.list, {
      signal,
      params: listParams(query),
    });
    return parseSchoolPage(payload);
  },

  async fetchSchool(id: string, signal?: AbortSignal): Promise<School> {
    return parseSchool(await http.get<unknown>(SCHOOL_ENDPOINTS.detail(id), { signal }));
  },

  /** The CSV file of the filtered list, in the list's sort order. */
  async exportSchools(query: Omit<SchoolListQuery, 'page' | 'pageSize'>): Promise<Blob> {
    const {
      page: _page,
      pageSize: _pageSize,
      ...params
    } = listParams({
      ...query,
      page: 1,
      pageSize: 1,
    });
    return http.get<Blob>(SCHOOL_ENDPOINTS.export, { params, responseType: 'blob' });
  },

  async suggestCode(): Promise<string> {
    return parseCodeSuggestion(await http.get<unknown>(SCHOOL_ENDPOINTS.codeSuggestion));
  },

  async checkCode(code: string, signal?: AbortSignal): Promise<SchoolCodeAvailability> {
    const payload = await http.get<unknown>(SCHOOL_ENDPOINTS.codeAvailability, {
      signal,
      params: { code },
    });
    return parseCodeAvailability(payload);
  },

  /** Sends the image bytes as the body; `onProgress` gets 0–100. */
  async uploadLogo(file: File, onProgress?: (percent: number) => void): Promise<UploadedLogo> {
    const payload = await http.post<unknown>(SCHOOL_ENDPOINTS.logos, file, {
      headers: { 'Content-Type': file.type },
      onUploadProgress: (event) => {
        if (onProgress && event.total) onProgress(Math.round((event.loaded / event.total) * 100));
      },
    });
    return parseUploadedLogo(payload);
  },

  async fetchLogo(id: string, signal?: AbortSignal): Promise<Blob> {
    return http.get<Blob>(SCHOOL_ENDPOINTS.logo(id), { signal, responseType: 'blob' });
  },

  async createSchool(request: CreateSchoolRequest): Promise<School> {
    return parseSchool(await http.post<unknown>(SCHOOL_ENDPOINTS.list, request));
  },

  async updateSchool(id: string, request: UpdateSchoolRequest): Promise<School> {
    return parseSchool(await http.patch<unknown>(SCHOOL_ENDPOINTS.detail(id), request));
  },

  async deactivateSchool(id: string): Promise<DeactivateSchoolResult> {
    return parseDeactivateResult(await http.post<unknown>(SCHOOL_ENDPOINTS.deactivate(id)));
  },

  async activateSchool(id: string): Promise<{ school: School; changed: boolean }> {
    return parseActivateResult(await http.post<unknown>(SCHOOL_ENDPOINTS.activate(id)));
  },

  async fetchAdmins(id: string, signal?: AbortSignal): Promise<SchoolAdmin[]> {
    return parseSchoolAdmins(await http.get<unknown>(SCHOOL_ENDPOINTS.admins(id), { signal }));
  },

  async createAdmin(
    id: string,
    request: CreateSchoolAdminRequest,
  ): Promise<CreateSchoolAdminResult> {
    return parseCreateSchoolAdminResult(
      await http.post<unknown>(SCHOOL_ENDPOINTS.admins(id), request),
    );
  },

  async resendInvitation(id: string, userId: string): Promise<SchoolAdmin> {
    return parseSchoolAdmin(await http.post<unknown>(SCHOOL_ENDPOINTS.invitation(id, userId)));
  },

  /** Public: the invited admin chooses a password. Signs nobody in. */
  async acceptInvitation(request: AcceptInvitationRequest): Promise<void> {
    await http.post<unknown>(AUTH_ENDPOINTS.acceptInvitation, request, { skipAuthHandling: true });
  },
};
