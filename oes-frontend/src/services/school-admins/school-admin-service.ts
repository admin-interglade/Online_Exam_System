import { http } from '@/services/api/api-client';
import { SCHOOL_ADMIN_ENDPOINTS } from '@/services/endpoints';
import { schoolService } from '@/services/schools/school-service';
import {
  type AuditHistory,
  type PasswordResetTriggerResult,
  type SchoolAdminAccount,
  type SchoolAdminInput,
  type SchoolAdminListQuery,
  type SchoolAdminPage,
  type StatusChangeResult,
} from '@/types/school-admins';
import { type School } from '@/types/schools';

import {
  parseAuditHistory,
  parseCreateResult,
  parseResetTrigger,
  parseSchoolAdminAccount,
  parseSchoolAdminPage,
  parseStatusChange,
} from './school-admin-parsers';

export const SCHOOL_ADMIN_QUERY_KEYS = {
  all: ['school-admins'] as const,
  lists: () => [...SCHOOL_ADMIN_QUERY_KEYS.all, 'list'] as const,
  list: (query: SchoolAdminListQuery) => [...SCHOOL_ADMIN_QUERY_KEYS.lists(), query] as const,
  detail: (id: string) => [...SCHOOL_ADMIN_QUERY_KEYS.all, 'detail', id] as const,
  history: (id: string) => [...SCHOOL_ADMIN_QUERY_KEYS.all, 'history', id] as const,
  schoolChoices: () => [...SCHOOL_ADMIN_QUERY_KEYS.all, 'school-choices'] as const,
};

/** Upper bound for the school picker (pages of 100), so a bad answer never loops forever. */
const MAX_SCHOOL_PAGES = 20;

function listParams(query: SchoolAdminListQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`,
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.schoolId) params.schoolId = query.schoolId;
  if (query.status) params.status = query.status;
  return params;
}

/** School Admin account management for Portal Admins. Every call throws ApiError on failure. */
export const schoolAdminService = {
  async fetchAccounts(query: SchoolAdminListQuery, signal?: AbortSignal): Promise<SchoolAdminPage> {
    const payload = await http.get<unknown>(SCHOOL_ADMIN_ENDPOINTS.list, {
      signal,
      params: listParams(query),
    });
    return parseSchoolAdminPage(payload);
  },

  async fetchAccount(id: string, signal?: AbortSignal): Promise<SchoolAdminAccount> {
    return parseSchoolAdminAccount(
      await http.get<unknown>(SCHOOL_ADMIN_ENDPOINTS.detail(id), { signal }),
    );
  },

  async createAccount(
    input: SchoolAdminInput,
  ): Promise<{ account: SchoolAdminAccount; replayed: boolean }> {
    return parseCreateResult(await http.post<unknown>(SCHOOL_ADMIN_ENDPOINTS.list, input));
  },

  async updateAccount(id: string, input: Partial<SchoolAdminInput>): Promise<SchoolAdminAccount> {
    return parseSchoolAdminAccount(
      await http.patch<unknown>(SCHOOL_ADMIN_ENDPOINTS.detail(id), input),
    );
  },

  async deactivate(id: string): Promise<StatusChangeResult> {
    return parseStatusChange(await http.post<unknown>(SCHOOL_ADMIN_ENDPOINTS.deactivate(id), {}));
  },

  async reactivate(id: string): Promise<StatusChangeResult> {
    return parseStatusChange(await http.post<unknown>(SCHOOL_ADMIN_ENDPOINTS.reactivate(id), {}));
  },

  async triggerPasswordReset(id: string): Promise<PasswordResetTriggerResult> {
    return parseResetTrigger(await http.post<unknown>(SCHOOL_ADMIN_ENDPOINTS.passwordReset(id)));
  },

  async resendInvitation(id: string): Promise<SchoolAdminAccount> {
    return parseSchoolAdminAccount(await http.post<unknown>(SCHOOL_ADMIN_ENDPOINTS.invitation(id)));
  },

  async fetchHistory(id: string, signal?: AbortSignal): Promise<AuditHistory> {
    return parseAuditHistory(
      await http.get<unknown>(SCHOOL_ADMIN_ENDPOINTS.history(id), { signal }),
    );
  },

  /** Every school of the organization (any status), by name, for pickers and filters. */
  async fetchSchoolChoices(signal?: AbortSignal): Promise<School[]> {
    const schools: School[] = [];
    for (let page = 1; page <= MAX_SCHOOL_PAGES; page += 1) {
      const result = await schoolService.fetchSchools(
        {
          q: '',
          status: null,
          board: null,
          state: null,
          city: '',
          page,
          pageSize: 100,
          sort: { field: 'name', direction: 'asc' },
        },
        signal,
      );
      schools.push(...result.items);
      if (page >= result.page.totalPages) break;
    }
    return schools;
  },
};
