import { http } from '@/services/api/api-client';
import { ADMIN_USER_ENDPOINTS } from '@/services/endpoints';
import {
  parseAuditHistory,
  parseResetTrigger,
} from '@/services/school-admins/school-admin-parsers';
import {
  type AdminStatusChangeResult,
  type AdminUser,
  type AdminUserInput,
  type AdminUserListQuery,
  type AdminUserPage,
  type AdminUserUpdate,
  type AuditHistory,
  type PasswordResetTriggerResult,
} from '@/types/admin-users';

import {
  parseAdminStatusChange,
  parseAdminUser,
  parseAdminUserPage,
  parseInviteResult,
} from './admin-user-parsers';

export const ADMIN_USER_QUERY_KEYS = {
  all: ['admin-users'] as const,
  lists: () => [...ADMIN_USER_QUERY_KEYS.all, 'list'] as const,
  list: (query: AdminUserListQuery) => [...ADMIN_USER_QUERY_KEYS.lists(), query] as const,
  detail: (id: string) => [...ADMIN_USER_QUERY_KEYS.all, 'detail', id] as const,
  history: (id: string) => [...ADMIN_USER_QUERY_KEYS.all, 'history', id] as const,
};

export function listParams(query: AdminUserListQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`,
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.role) params.role = query.role;
  if (query.status) params.status = query.status;
  return params;
}

/** Administrator account management for Organization Admins. Every call throws ApiError on failure. */
export const adminUserService = {
  async fetchAccounts(query: AdminUserListQuery, signal?: AbortSignal): Promise<AdminUserPage> {
    return parseAdminUserPage(
      await http.get<unknown>(ADMIN_USER_ENDPOINTS.list, { signal, params: listParams(query) }),
    );
  },

  async fetchAccount(id: string, signal?: AbortSignal): Promise<AdminUser> {
    return parseAdminUser(await http.get<unknown>(ADMIN_USER_ENDPOINTS.detail(id), { signal }));
  },

  async invite(input: AdminUserInput): Promise<{ account: AdminUser; replayed: boolean }> {
    return parseInviteResult(await http.post<unknown>(ADMIN_USER_ENDPOINTS.list, input));
  },

  async updateAccount(id: string, input: AdminUserUpdate): Promise<AdminUser> {
    return parseAdminUser(await http.patch<unknown>(ADMIN_USER_ENDPOINTS.detail(id), input));
  },

  async deactivate(id: string, reason?: string): Promise<AdminStatusChangeResult> {
    return parseAdminStatusChange(
      await http.post<unknown>(ADMIN_USER_ENDPOINTS.deactivate(id), reason ? { reason } : {}),
    );
  },

  async reactivate(id: string, reason?: string): Promise<AdminStatusChangeResult> {
    return parseAdminStatusChange(
      await http.post<unknown>(ADMIN_USER_ENDPOINTS.reactivate(id), reason ? { reason } : {}),
    );
  },

  async triggerPasswordReset(id: string): Promise<PasswordResetTriggerResult> {
    return parseResetTrigger(await http.post<unknown>(ADMIN_USER_ENDPOINTS.passwordReset(id)));
  },

  async resendInvitation(id: string): Promise<AdminUser> {
    return parseAdminUser(await http.post<unknown>(ADMIN_USER_ENDPOINTS.invitation(id)));
  },

  async fetchHistory(id: string, signal?: AbortSignal): Promise<AuditHistory> {
    return parseAuditHistory(await http.get<unknown>(ADMIN_USER_ENDPOINTS.history(id), { signal }));
  },
};
