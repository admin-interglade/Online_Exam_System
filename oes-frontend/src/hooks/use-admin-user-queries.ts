import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { ADMIN_USER_QUERY_KEYS, adminUserService } from '@/services/admin-users/admin-user-service';
import {
  type AdminUser,
  type AdminUserInput,
  type AdminUserListQuery,
  type AdminUserUpdate,
} from '@/types/admin-users';

/**
 * Administrator account management queries and mutations (oes-backend ADR 0017). Pages render
 * their own error UI, so the global toast is suppressed. A successful change refreshes the
 * account, its history and every list: the "last Organization Admin" flag can move between rows.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;

export function useAdminUsers(query: AdminUserListQuery) {
  return useQuery({
    queryKey: ADMIN_USER_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => adminUserService.fetchAccounts(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

export function useAdminUser(id: string) {
  return useQuery({
    queryKey: ADMIN_USER_QUERY_KEYS.detail(id),
    queryFn: ({ signal }) => adminUserService.fetchAccount(id, signal),
    meta: OWN_ERROR_UI,
  });
}

export function useAdminUserHistory(id: string) {
  return useQuery({
    queryKey: ADMIN_USER_QUERY_KEYS.history(id),
    queryFn: ({ signal }) => adminUserService.fetchHistory(id, signal),
    meta: OWN_ERROR_UI,
  });
}

function useRefreshAccount() {
  const queryClient = useQueryClient();
  return (account: AdminUser) => {
    queryClient.setQueryData(ADMIN_USER_QUERY_KEYS.detail(account.id), account);
    // Other accounts' allowed actions depend on this one (last Organization Admin rule).
    void queryClient.invalidateQueries({
      queryKey: ADMIN_USER_QUERY_KEYS.all,
      predicate: (query) =>
        JSON.stringify(query.queryKey) !== JSON.stringify(ADMIN_USER_QUERY_KEYS.detail(account.id)),
    });
  };
}

export function useInviteAdminUser() {
  const refresh = useRefreshAccount();
  return useMutation({
    mutationFn: (input: AdminUserInput) => adminUserService.invite(input),
    onSuccess: ({ account }) => {
      refresh(account);
    },
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateAdminUser(id: string) {
  const refresh = useRefreshAccount();
  return useMutation({
    mutationFn: (input: AdminUserUpdate) => adminUserService.updateAccount(id, input),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export type AdminUserCommand = 'deactivate' | 'reactivate' | 'reset' | 'invite';

/** One mutation for the account actions, so a screen can block repeats while one runs. */
export function useAdminUserCommand() {
  const refresh = useRefreshAccount();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, command }: { id: string; command: AdminUserCommand }) => {
      switch (command) {
        case 'deactivate':
          return { kind: 'status' as const, result: await adminUserService.deactivate(id) };
        case 'reactivate':
          return { kind: 'status' as const, result: await adminUserService.reactivate(id) };
        case 'reset':
          return {
            kind: 'reset' as const,
            result: await adminUserService.triggerPasswordReset(id),
          };
        default:
          return { kind: 'invite' as const, result: await adminUserService.resendInvitation(id) };
      }
    },
    onSuccess: (outcome, { id }) => {
      if (outcome.kind === 'status') refresh(outcome.result.account);
      else if (outcome.kind === 'invite') refresh(outcome.result);
      else void queryClient.invalidateQueries({ queryKey: ADMIN_USER_QUERY_KEYS.history(id) });
    },
    meta: OWN_ERROR_UI,
  });
}
